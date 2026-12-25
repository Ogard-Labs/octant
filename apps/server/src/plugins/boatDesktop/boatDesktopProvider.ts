/**
 * The Boat.dev desktop provider: a disposable Ubuntu desktop VM in the
 * person's own Boat.dev account (`https://boat.dev/api/v1`).
 *
 * It is a plugin-shaped driver. It imports only `@octant/contracts` and the
 * desktop-provider seam and reaches Boat.dev only through the
 * {@link DesktopHttpsPort} the host gives it, which sends nothing outside
 * {@link BOAT_DESKTOP_HOSTS} and attaches the person's Bearer API key itself.
 *
 * Every sandbox is created with:
 * - `Idempotency-Key` set to the lease id so a retried create never mints a
 *   second billable VM,
 * - `noEnv: true` so none of the account's secrets or environment files enter
 *   the disposable desktop,
 * - `snapshots: false` and `monitoring: false` so stopping erases disk state
 *   and Boat keeps no command history or metrics,
 * - `ttlSeconds` set past the lease expiry so Boat stops billing even if this
 *   host never returns,
 * - `labels` tagging this host and lease for restart orphan reconciliation, and
 * - `network` enforcing `mode: "deny"` or `"open"` with `inbound: "boat-only"`.
 *   Boat gates network policies by plan (`403 plan_required`); a plan that
 *   cannot enforce the recipe's network policy is refused explicitly rather
 *   than silently falling back to open network.
 *
 * Screen capture, mouse/keyboard input, file delivery, and app launch run over
 * Boat's sandbox command and file APIs on `DISPLAY=:0` — never through Boat's
 * integrated `/prompt` endpoint (which extends `archiveAfter` and runs a
 * separate agent).
 *
 * Deletion sends `DELETE /sandboxes/{sandboxId}` with the required
 * `X-Ascii-Confirm-Delete` header and polls Boat's async `202` deletion
 * operation plus `GET /sandboxes/{sandboxId}` until `404` before reporting
 * `gone`.
 */
import type { ComputerControlResult } from "@octant/contracts/computer-use-plugin";
import {
  decodeDesktopLeaseId,
  decodeDesktopProviderId,
  decodeUtcTimestamp,
  type DesktopCredentialRef,
  type DesktopHostTag,
  type DesktopInputEvent,
  type DesktopRecipe,
  type UtcTimestamp,
} from "@octant/contracts";
import {
  DESKTOP_CREDENTIAL_REJECTED,
  maxDesktopFrameBytes,
  pngDimensions,
  ScreenshotDesktopControl,
  x11Keysym,
  type DesktopFrameResult,
  type DesktopHandle,
  type DesktopHttpsPort,
  type DesktopHttpsResult,
  type DesktopInputResult,
  type DesktopOwnedResource,
  type DesktopProvider,
} from "@octant/plugin-host/ports/desktop-provider";

export const BOAT_DESKTOP_PROVIDER_ID = decodeDesktopProviderId("boat");
/** Only Boat.dev's published API host is declared and reachable. */
export const BOAT_DESKTOP_HOSTS: ReadonlyArray<string> = ["boat.dev"];
const BOAT_API_ORIGIN = "https://boat.dev/api/v1";
/** Boat's standard 4 vCPU / 8 GB machine type when a recipe names none. */
export const BOAT_DEFAULT_MACHINE_TYPE = "default";
const BOAT_MACHINE_TYPES: ReadonlySet<string> = new Set(["small", "default", "large", "xlarge"]);
/** Label keys written on every sandbox Octant creates for restart reconciliation. */
export const BOAT_LEASE_LABEL_KEY = "octantLease";
export const BOAT_HOST_LABEL_KEY = "octantHost";
/**
 * Boat's auto-stop runs this long past the lease expiry so the host's own
 * clock releases first while Boat still stops a desktop if the host dies.
 */
const PROVIDER_EXPIRY_MARGIN_SECONDS = 120;
const BOAT_MAX_TTL_SECONDS = 2_592_000;
/** Boat's inline `PUT /sandboxes/{id}/files` limit (5 MiB after decoding). */
const BOAT_MAX_INLINE_FILE_BYTES = 5 * 1024 * 1024;
const MAX_LISTING_PAGES = 20;
const MAX_JSON_RESPONSE_BYTES = 16 * 1024 * 1024;
const DEFAULT_POLL_DELAY_MS = 500;
const MAX_PROVISION_POLLS = 180;
const MAX_DELETE_POLLS = 40;
const FRAME_PATH = "/tmp/octant-frame.png";
const INBOX = "/home/user/inbox";
const INCOMING = "/home/user/.octant-incoming";
const SANDBOX_ID = /^bx_[23456789abcdefghjkmnpqrstuvwxyz]{8}$/;
const OPERATION_ID = /^bdop_[a-f0-9]{32}$/;
const BUTTONS = { left: "1", middle: "2", right: "3" } as const;
const SCROLL_PIXELS_PER_CLICK = 100;
const MAX_SCROLL_CLICKS = 10;

const READY_STATES: ReadonlySet<string> = new Set(["ready", "idle", "running"]);
const TERMINAL_CREATE_STATES: ReadonlySet<string> = new Set(["error", "cancelled", "archived"]);

/** Ensures X display `:0` is running at or sized to the requested dimensions. */
const ENSURE_DISPLAY = `set -u
if ! xdpyinfo -display :0 >/dev/null 2>&1; then
  setsid -f Xvfb :0 -ac -screen 0 "$1x$2x24" -retro -dpi 96 -nolisten tcp -nolisten unix </dev/null >/dev/null 2>&1
  tries=0
  until xdpyinfo -display :0 >/dev/null 2>&1; do
    tries=$((tries + 1))
    if [ "$tries" -gt 200 ]; then exit 1; fi
    sleep 0.1
  done
elif command -v xrandr >/dev/null 2>&1; then
  DISPLAY=:0 xrandr --fb "$1x$2" >/dev/null 2>&1 || true
fi`;

const TAKE_FRAME = `set -eu
rm -f -- "$1"
if command -v scrot >/dev/null 2>&1; then
  DISPLAY=:0 scrot "$1"
else
  DISPLAY=:0 import -window root "$1"
fi`;

const PLACE_IN_INBOX = `set -eu
chmod 0444 -- "$1"
mkdir -p -- "$2"
mv -f -- "$1" "$2/$3"`;

const LAUNCH_APP = `set -eu
apps="$HOME/.octant-apps"
mkdir -p -- "$apps"
rm -f -- "$apps/$2"
cp -- "$1/$2" "$apps/$2"
chmod 0500 -- "$apps/$2"
cd "$HOME"
DISPLAY=:0 setsid "$apps/$2" </dev/null >/dev/null 2>&1 &
echo "$!"`;

interface Session {
  readonly sandboxId: string;
  readonly credentialRef: DesktopCredentialRef;
  readonly screen: DesktopRecipe["screen"];
  readonly control: ScreenshotDesktopControl;
}

const failed = (reason: string) => ({ status: "failed" as const, reason });
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function json(result: DesktopHttpsResult): unknown {
  if (result.status !== "answered") return undefined;
  try {
    return JSON.parse(new TextDecoder().decode(result.body));
  } catch {
    return undefined;
  }
}

function boatErrorCode(payload: unknown): string | undefined {
  if (!isRecord(payload)) return undefined;
  if (typeof payload.code === "string" && payload.code.length > 0) return payload.code;
  if (isRecord(payload.error) && typeof payload.error.code === "string") {
    return payload.error.code;
  }
  return undefined;
}

function timeoutSeconds(at: UtcTimestamp, now: number): number {
  const seconds = Math.ceil((Date.parse(at) - now) / 1_000) + PROVIDER_EXPIRY_MARGIN_SECONDS;
  return Math.min(BOAT_MAX_TTL_SECONDS, Math.max(1, seconds));
}

function readTimestamp(value: unknown): UtcTimestamp | undefined {
  if (typeof value !== "string" || Number.isNaN(Date.parse(value))) return undefined;
  try {
    return decodeUtcTimestamp(new Date(Date.parse(value)).toISOString());
  } catch {
    return undefined;
  }
}

/** Single-quotes an argument safely for POSIX `/bin/sh`. */
function shellQuote(arg: string): string {
  return `'${arg.replaceAll("'", "'\\''")}'`;
}

/** Builds a POSIX `sh -c <script> <argv0> <args...>` command string with zero interpolation. */
function shCommand(script: string, argv0: string, args: ReadonlyArray<string>): string {
  return ["sh", "-c", script, argv0, ...args].map(shellQuote).join(" ");
}

const BASE64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function bytesToBase64(bytes: Uint8Array): string {
  const parts: Array<string> = [];
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i] ?? 0;
    const has1 = i + 1 < bytes.length;
    const has2 = i + 2 < bytes.length;
    const b1 = has1 ? (bytes[i + 1] ?? 0) : 0;
    const b2 = has2 ? (bytes[i + 2] ?? 0) : 0;
    const triple = (b0 << 16) | (b1 << 8) | b2;
    parts.push(
      BASE64_ALPHABET[(triple >> 18) & 0x3f] ?? "",
      BASE64_ALPHABET[(triple >> 12) & 0x3f] ?? "",
      has1 ? (BASE64_ALPHABET[(triple >> 6) & 0x3f] ?? "") : "=",
      has2 ? (BASE64_ALPHABET[triple & 0x3f] ?? "") : "=",
    );
  }
  return parts.join("");
}

function base64ToBytes(encoded: string): Uint8Array | undefined {
  const clean = encoded.replaceAll(/\s+/g, "");
  if (clean.length % 4 !== 0) return undefined;
  const padding = clean.endsWith("==") ? 2 : clean.endsWith("=") ? 1 : 0;
  const out = new Uint8Array((clean.length / 4) * 3 - padding);
  let outIndex = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const c0 = BASE64_ALPHABET.indexOf(clean[i] ?? "");
    const c1 = BASE64_ALPHABET.indexOf(clean[i + 1] ?? "");
    const ch2 = clean[i + 2] ?? "";
    const ch3 = clean[i + 3] ?? "";
    const c2 = ch2 === "=" ? 0 : BASE64_ALPHABET.indexOf(ch2);
    const c3 = ch3 === "=" ? 0 : BASE64_ALPHABET.indexOf(ch3);
    if (c0 < 0 || c1 < 0 || c2 < 0 || c3 < 0) return undefined;
    const triple = (c0 << 18) | (c1 << 12) | (c2 << 6) | c3;
    if (outIndex < out.length) out[outIndex++] = (triple >> 16) & 0xff;
    if (outIndex < out.length) out[outIndex++] = (triple >> 8) & 0xff;
    if (outIndex < out.length) out[outIndex++] = triple & 0xff;
  }
  return out;
}

function xdotoolArgs(
  event: DesktopInputEvent,
  screen: DesktopRecipe["screen"],
): ReadonlyArray<string> | { readonly refused: string } {
  const point = (x: number, y: number): ReadonlyArray<string> | undefined => {
    const column = Math.floor(x);
    const row = Math.floor(y);
    if (!Number.isSafeInteger(column) || !Number.isSafeInteger(row)) return undefined;
    if (column < 0 || row < 0 || column >= screen.width || row >= screen.height) return undefined;
    return [String(column), String(row)];
  };
  switch (event.kind) {
    case "pointer": {
      const at = point(event.x, event.y);
      if (at === undefined) return { refused: "outside-screen" };
      if (event.action === "move") return ["mousemove", ...at];
      return [
        "mousemove",
        ...at,
        event.action === "down" ? "mousedown" : "mouseup",
        BUTTONS[event.button ?? "left"],
      ];
    }
    case "key": {
      const keysym = x11Keysym(event.key);
      if (keysym === undefined) return { refused: "unsupported-key" };
      return [event.action === "down" ? "keydown" : "keyup", keysym];
    }
    case "text":
      return ["type", "--", event.text];
    case "scroll": {
      const at = point(event.x, event.y);
      if (at === undefined) return { refused: "outside-screen" };
      const vertical = event.deltaY !== 0;
      const delta = vertical ? event.deltaY : event.deltaX;
      if (delta === 0) return { refused: "invalid-scroll" };
      const button = vertical ? (delta > 0 ? "5" : "4") : delta > 0 ? "7" : "6";
      const clicks = Math.min(
        MAX_SCROLL_CLICKS,
        Math.max(1, Math.round(Math.abs(delta) / SCROLL_PIXELS_PER_CLICK)),
      );
      return ["mousemove", ...at, "click", "--repeat", String(clicks), button];
    }
  }
}

async function sleepMs(ms: number, signal?: AbortSignal): Promise<boolean> {
  if (ms <= 0) return signal?.aborted !== true;
  if (signal?.aborted === true) return false;
  return await new Promise<boolean>((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve(true);
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export interface BoatDesktopProviderOptions {
  readonly now?: () => number;
  readonly pollDelayMs?: number;
  readonly deletePollDelayMs?: number;
  readonly maxDeletePolls?: number;
}

export function createBoatDesktopProvider(
  https: DesktopHttpsPort,
  options: BoatDesktopProviderOptions = {},
): DesktopProvider {
  const now = options.now ?? (() => Date.now());
  const pollDelayMs = options.pollDelayMs ?? DEFAULT_POLL_DELAY_MS;
  const deletePollDelayMs = options.deletePollDelayMs ?? DEFAULT_POLL_DELAY_MS;
  const maxDeletePolls = options.maxDeletePolls ?? MAX_DELETE_POLLS;
  const sessions = new Map<string, Session>();
  const pendingDeletions = new Map<string, string>();

  const api = (
    method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
    path: string,
    credentialRef: DesktopCredentialRef,
    extra: {
      readonly body?: unknown;
      readonly headers?: Readonly<Record<string, string>>;
      readonly maxResponseBytes?: number;
      readonly signal?: AbortSignal;
    } = {},
  ) =>
    https.request({
      method,
      url: `${BOAT_API_ORIGIN}${path}`,
      credential: { ref: credentialRef, header: "Authorization", scheme: "Bearer" },
      headers: {
        ...extra.headers,
        ...(extra.body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(extra.body === undefined ? {} : { body: JSON.stringify(extra.body) }),
      maxResponseBytes: extra.maxResponseBytes ?? MAX_JSON_RESPONSE_BYTES,
      ...(extra.signal === undefined ? {} : { signal: extra.signal }),
    });

  async function runCommand(
    sandboxId: string,
    credentialRef: DesktopCredentialRef,
    command: string,
    signal?: AbortSignal,
  ): Promise<
    | { readonly status: "exited"; readonly exitCode: number; readonly stdout: string }
    | { readonly status: "unreachable" }
    | { readonly status: "failed" }
  > {
    const answered = await api("POST", `/sandboxes/${sandboxId}/commands`, credentialRef, {
      body: { command, timeoutSeconds: 60 },
      ...(signal === undefined ? {} : { signal }),
    });
    if (answered.status === "failed" || answered.status === "cancelled") {
      return { status: "unreachable" };
    }
    if (answered.status !== "answered" || answered.httpStatus !== 200) {
      return { status: "failed" };
    }
    const body = json(answered);
    if (!isRecord(body) || typeof body.exitCode !== "number") return { status: "failed" };
    return {
      status: "exited",
      exitCode: body.exitCode,
      stdout: typeof body.stdout === "string" ? body.stdout : "",
    };
  }

  async function readFile(
    sandboxId: string,
    credentialRef: DesktopCredentialRef,
    path: string,
    maxBytes: number,
    signal?: AbortSignal,
  ): Promise<
    | { readonly status: "read"; readonly bytes: Uint8Array }
    | { readonly status: "unreachable" }
    | { readonly status: "failed" }
  > {
    const query = `path=${encodeURIComponent(path)}&encoding=base64`;
    // Base64 expands 3 bytes into 4 plus JSON envelope overhead.
    const maxResponseBytes = Math.ceil((maxBytes * 4) / 3) + 65_536;
    const answered = await api("GET", `/sandboxes/${sandboxId}/files?${query}`, credentialRef, {
      maxResponseBytes,
      ...(signal === undefined ? {} : { signal }),
    });
    if (answered.status === "failed" || answered.status === "cancelled") {
      return { status: "unreachable" };
    }
    if (answered.status !== "answered" || answered.httpStatus !== 200) {
      return { status: "failed" };
    }
    const body = json(answered);
    if (!isRecord(body) || typeof body.content !== "string") return { status: "failed" };
    const decoded = base64ToBytes(body.content);
    if (decoded === undefined || decoded.byteLength > maxBytes) return { status: "failed" };
    return { status: "read", bytes: decoded };
  }

  async function writeFile(
    sandboxId: string,
    credentialRef: DesktopCredentialRef,
    path: string,
    bytes: Uint8Array,
  ): Promise<"written" | "unreachable" | "failed"> {
    const answered = await api("PUT", `/sandboxes/${sandboxId}/files`, credentialRef, {
      body: { path, encoding: "base64", content: bytesToBase64(bytes) },
    });
    if (answered.status === "failed" || answered.status === "cancelled") return "unreachable";
    return answered.status === "answered" && answered.httpStatus === 200 ? "written" : "failed";
  }

  async function discard(sandboxId: string, credentialRef: DesktopCredentialRef): Promise<void> {
    await api("DELETE", `/sandboxes/${sandboxId}`, credentialRef, {
      headers: { "X-Ascii-Confirm-Delete": sandboxId },
    });
  }

  async function waitUntilReady(
    sandboxId: string,
    credentialRef: DesktopCredentialRef,
    signal: AbortSignal,
  ): Promise<
    | { readonly status: "ready"; readonly archiveAfter: UtcTimestamp | undefined }
    | { readonly status: "cancelled" }
    | { readonly status: "failed"; readonly reason: string }
  > {
    for (let attempt = 0; attempt < MAX_PROVISION_POLLS; attempt += 1) {
      if (signal.aborted) return { status: "cancelled" };
      const answered = await api("GET", `/sandboxes/${sandboxId}`, credentialRef, { signal });
      if (answered.status === "cancelled" || signal.aborted) return { status: "cancelled" };
      if (answered.status !== "answered") return failed("sandbox-unreachable");
      if (answered.httpStatus === 404) return failed("sandbox-disappeared");
      if (answered.httpStatus !== 200) return failed(`get-answered-${answered.httpStatus}`);
      const payload = json(answered);
      const sandbox = isRecord(payload) && isRecord(payload.sandbox) ? payload.sandbox : undefined;
      const state = typeof sandbox?.state === "string" ? sandbox.state : undefined;
      if (state !== undefined && READY_STATES.has(state)) {
        return { status: "ready", archiveAfter: readTimestamp(sandbox?.archiveAfter) };
      }
      if (state !== undefined && TERMINAL_CREATE_STATES.has(state)) {
        return failed(`sandbox-${state}`);
      }
      const keptGoing = await sleepMs(pollDelayMs, signal);
      if (!keptGoing) return { status: "cancelled" };
    }
    return failed("provision-timed-out");
  }

  function sessionOf(handle: DesktopHandle): Session | undefined {
    return sessions.get(handle.resource);
  }

  async function frameOf(session: Session, signal?: AbortSignal): Promise<DesktopFrameResult> {
    if (signal?.aborted === true) return failed("cancelled");
    const taken = await runCommand(
      session.sandboxId,
      session.credentialRef,
      shCommand(TAKE_FRAME, "octant-frame", [FRAME_PATH]),
      signal,
    );
    if (taken.status === "unreachable") return { status: "not-connected" };
    if (taken.status !== "exited" || taken.exitCode !== 0) return failed("frame-unavailable");
    const read = await readFile(
      session.sandboxId,
      session.credentialRef,
      FRAME_PATH,
      maxDesktopFrameBytes(session.screen),
      signal,
    );
    if (read.status === "unreachable") return { status: "not-connected" };
    if (read.status !== "read") return failed("frame-unavailable");
    const size = pngDimensions(read.bytes);
    if (
      size === undefined ||
      size.width < 1 ||
      size.height < 1 ||
      size.width > session.screen.width ||
      size.height > session.screen.height
    ) {
      return failed("frame-out-of-bounds");
    }
    return {
      status: "frame",
      frame: { mediaType: "image/png", width: size.width, height: size.height, bytes: read.bytes },
    };
  }

  async function inputTo(session: Session, event: DesktopInputEvent): Promise<DesktopInputResult> {
    const args = xdotoolArgs(event, session.screen);
    if (!Array.isArray(args)) {
      return { status: "refused", reason: "refused" in args ? args.refused : "unsupported" };
    }
    const command = `DISPLAY=:0 ${["xdotool", ...args].map(shellQuote).join(" ")}`;
    const ran = await runCommand(session.sandboxId, session.credentialRef, command);
    if (ran.status === "unreachable") return { status: "not-connected" };
    return ran.status === "exited" && ran.exitCode === 0
      ? { status: "delivered" }
      : failed("input-failed");
  }

  const provider: DesktopProvider = {
    kind: "desktop-provider",
    id: BOAT_DESKTOP_PROVIDER_ID,
    displayName: "Boat.dev",
    locality: "cloud",
    billed: true,
    hosts: BOAT_DESKTOP_HOSTS,
    status: async () => ({ status: "ready" }),
    acquire: async (request) => {
      if (request.signal.aborted) return { status: "cancelled" };
      const credentialRef = request.recipe.credentialRef;
      if (credentialRef === undefined) return { status: "refused", reason: "credential-required" };
      const machineType = request.recipe.image ?? BOAT_DEFAULT_MACHINE_TYPE;
      if (!BOAT_MACHINE_TYPES.has(machineType)) {
        return { status: "refused", reason: "invalid-image" };
      }
      const created = await api("POST", "/sandboxes", credentialRef, {
        headers: { "Idempotency-Key": String(request.leaseId).toLowerCase() },
        body: {
          type: machineType,
          ttlSeconds: timeoutSeconds(request.expiresAt, now()),
          snapshots: false,
          monitoring: false,
          noEnv: true,
          labels: {
            [BOAT_LEASE_LABEL_KEY]: String(request.leaseId),
            [BOAT_HOST_LABEL_KEY]: String(request.hostTag),
          },
          network: {
            mode: request.recipe.network === "allow" ? "open" : "deny",
            inbound: "boat-only",
          },
        },
        signal: request.signal,
      });
      if (created.status === "cancelled") return { status: "cancelled" };
      if (created.status === "refused") return { status: "refused", reason: created.reason };
      if (created.status === "failed") return { status: "not-connected" };
      const payload = json(created);
      const code = boatErrorCode(payload);
      if (created.httpStatus === 401) {
        return { status: "refused", reason: DESKTOP_CREDENTIAL_REJECTED };
      }
      if (created.httpStatus === 402) {
        return { status: "refused", reason: "billing-required" };
      }
      if (created.httpStatus === 403) {
        if (code === "plan_required") {
          return { status: "refused", reason: "network-policy-plan-required" };
        }
        if (code === "machine_class_plan_required" || code === "trial_machine_class_not_allowed") {
          return { status: "refused", reason: "machine-class-plan-required" };
        }
        if (code === "org_suspended") {
          return { status: "refused", reason: "billing-required" };
        }
        return { status: "refused", reason: DESKTOP_CREDENTIAL_REJECTED };
      }
      if (created.httpStatus === 409 && code === "network_policy_unsupported") {
        return { status: "refused", reason: "network-policy-unsupported" };
      }
      if (created.httpStatus !== 202 && created.httpStatus !== 201 && created.httpStatus !== 200) {
        return failed(`create-answered-${created.httpStatus}`);
      }
      const sandbox = isRecord(payload) && isRecord(payload.sandbox) ? payload.sandbox : undefined;
      const sandboxId = sandbox?.id;
      if (typeof sandboxId !== "string" || !SANDBOX_ID.test(sandboxId)) {
        return failed("create-unreadable");
      }
      if (request.signal.aborted) {
        await discard(sandboxId, credentialRef);
        return { status: "cancelled" };
      }
      let archiveAfter = readTimestamp(sandbox?.archiveAfter);
      const state = typeof sandbox?.state === "string" ? sandbox.state : undefined;
      if (state === undefined || !READY_STATES.has(state)) {
        const ready = await waitUntilReady(sandboxId, credentialRef, request.signal);
        if (ready.status === "cancelled") {
          await discard(sandboxId, credentialRef);
          return { status: "cancelled" };
        }
        if (ready.status !== "ready") {
          await discard(sandboxId, credentialRef);
          return ready;
        }
        archiveAfter = ready.archiveAfter ?? archiveAfter;
      }
      if (archiveAfter === undefined) {
        await discard(sandboxId, credentialRef);
        return failed("provider-expiry-unknown");
      }
      const { screen } = request.recipe;
      const display = await runCommand(
        sandboxId,
        credentialRef,
        shCommand(ENSURE_DISPLAY, "octant-display", [String(screen.width), String(screen.height)]),
        request.signal,
      );
      if (request.signal.aborted) {
        await discard(sandboxId, credentialRef);
        return { status: "cancelled" };
      }
      if (display.status !== "exited" || display.exitCode !== 0) {
        await discard(sandboxId, credentialRef);
        return failed("desktop-did-not-start");
      }
      const session: Session = {
        sandboxId,
        credentialRef,
        screen,
        control: new ScreenshotDesktopControl({
          screen,
          launch: async (appId) => {
            const ran = await runCommand(
              sandboxId,
              credentialRef,
              shCommand(LAUNCH_APP, "octant-launch", [INBOX, appId]),
            );
            if (ran.status === "unreachable") return { status: "unreachable" };
            const pid = ran.status === "exited" && ran.exitCode === 0 ? ran.stdout.trim() : "";
            return /^[1-9][0-9]{0,8}$/.test(pid)
              ? { status: "launched", pid: Number(pid) }
              : { status: "failed" };
          },
          alive: async (pid) => {
            const ran = await runCommand(
              sandboxId,
              credentialRef,
              ["kill", "-0", String(pid)].map(shellQuote).join(" "),
            );
            if (ran.status === "unreachable") return "unreachable";
            return ran.status === "exited" && ran.exitCode === 0 ? "running" : "gone";
          },
          frame: () => frameOf(session),
          input: (event) => inputTo(session, event),
        }),
      };
      sessions.set(sandboxId, session);
      return {
        status: "acquired",
        handle: { leaseId: request.leaseId, resource: sandboxId, credentialRef },
        providerExpiresAt: archiveAfter,
      };
    },
    extend: async (handle, expiresAt) => {
      const credentialRef = handle.credentialRef;
      if (credentialRef === undefined) return { status: "refused", reason: "credential-required" };
      const updated = await api("PATCH", `/sandboxes/${handle.resource}`, credentialRef, {
        body: { ttlSeconds: timeoutSeconds(expiresAt, now()) },
      });
      if (updated.status !== "answered") return { status: "not-connected" };
      if (updated.httpStatus === 401 || updated.httpStatus === 403) {
        return { status: "refused", reason: DESKTOP_CREDENTIAL_REJECTED };
      }
      if (updated.httpStatus === 404) return failed("not-found");
      if (updated.httpStatus !== 200) return failed(`extend-answered-${updated.httpStatus}`);
      const payload = json(updated);
      const sandbox = isRecord(payload) && isRecord(payload.sandbox) ? payload.sandbox : undefined;
      const reported = readTimestamp(sandbox?.archiveAfter);
      if (reported === undefined) return failed("provider-expiry-unknown");
      if (Date.parse(reported) < Date.parse(expiresAt)) return failed("provider-expiry-short");
      return { status: "extended", expiresAt: reported };
    },
    screen: async (handle) => {
      const session = sessionOf(handle);
      if (session === undefined) return failed("not-running");
      return {
        status: "ready",
        screen: {
          frame: (signal) => frameOf(session, signal),
          input: (event) => inputTo(session, event),
          close: async () => undefined,
        },
      };
    },
    control: async (handle, command): Promise<ComputerControlResult> => {
      const session = sessionOf(handle);
      return session === undefined
        ? { kind: "failed", reason: "not-running", message: "The desktop is not running." }
        : session.control.control(command);
    },
    deliver: async (handle, name, bytes) => {
      const session = sessionOf(handle);
      if (session === undefined) return failed("not-running");
      if (bytes.byteLength > BOAT_MAX_INLINE_FILE_BYTES) {
        return { status: "refused", reason: "artifact-too-large" };
      }
      const staged = `${INCOMING}/${name}`;
      const written = await writeFile(session.sandboxId, session.credentialRef, staged, bytes);
      if (written === "unreachable") return { status: "not-connected" };
      if (written !== "written") return failed("upload-failed");
      const placed = await runCommand(
        session.sandboxId,
        session.credentialRef,
        shCommand(PLACE_IN_INBOX, "octant-deliver", [staged, INBOX, name]),
      );
      if (placed.status === "unreachable") return { status: "not-connected" };
      if (placed.status !== "exited" || placed.exitCode !== 0) return failed("place-failed");
      session.control.sent(name);
      return { status: "delivered" };
    },
    release: async (handle) => {
      sessions.delete(handle.resource);
      const credentialRef = handle.credentialRef;
      if (credentialRef === undefined) return failed("credential-required");
      const deleted = await api("DELETE", `/sandboxes/${handle.resource}`, credentialRef, {
        headers: { "X-Ascii-Confirm-Delete": handle.resource },
      });
      if (deleted.status === "refused") return failed(deleted.reason);
      if (deleted.status !== "answered") return { status: "not-connected" };
      if (deleted.httpStatus === 404) {
        pendingDeletions.delete(handle.resource);
        return { status: "released" };
      }
      if (deleted.httpStatus === 202 || deleted.httpStatus === 200) {
        const payload = json(deleted);
        const operation =
          isRecord(payload) && isRecord(payload.operation) ? payload.operation : undefined;
        if (typeof operation?.id === "string" && OPERATION_ID.test(operation.id)) {
          pendingDeletions.set(handle.resource, operation.id);
        }
        return { status: "released" };
      }
      return failed(`delete-answered-${deleted.httpStatus}`);
    },
    verifyGone: async (handle) => {
      const credentialRef = handle.credentialRef;
      if (credentialRef === undefined) return failed("credential-required");
      for (let attempt = 0; attempt < maxDeletePolls; attempt += 1) {
        const opId = pendingDeletions.get(handle.resource);
        if (opId !== undefined) {
          const opAnswered = await api("GET", `/deletion-operations/${opId}`, credentialRef);
          if (opAnswered.status === "refused") return failed(opAnswered.reason);
          if (opAnswered.status !== "answered") return { status: "not-connected" };
          if (opAnswered.httpStatus === 200) {
            const payload = json(opAnswered);
            const operation =
              isRecord(payload) && isRecord(payload.operation) ? payload.operation : undefined;
            if (operation?.status === "blocked") {
              return failed("deletion-blocked");
            }
            if (operation?.status === "completed") {
              pendingDeletions.delete(handle.resource);
            }
          }
        }
        const answered = await api("GET", `/sandboxes/${handle.resource}`, credentialRef);
        if (answered.status === "refused") return failed(answered.reason);
        if (answered.status !== "answered") return { status: "not-connected" };
        if (answered.httpStatus === 404) {
          pendingDeletions.delete(handle.resource);
          return { status: "gone" };
        }
        if (answered.httpStatus !== 200) {
          return failed(`get-answered-${answered.httpStatus}`);
        }
        if (attempt + 1 < maxDeletePolls) {
          await sleepMs(deletePollDelayMs);
        }
      }
      return { status: "present" };
    },
    listOwned: async (hostTag, credentialRef) => {
      if (credentialRef === undefined) return failed("credential-required");
      const resources: Array<DesktopOwnedResource> = [];
      let cursor: string | undefined;
      for (let page = 0; page < MAX_LISTING_PAGES; page += 1) {
        const query = [
          `label=${encodeURIComponent(`${BOAT_HOST_LABEL_KEY}=${String(hostTag)}`)}`,
          "limit=100",
          ...(cursor === undefined ? [] : [`cursor=${encodeURIComponent(cursor)}`]),
        ].join("&");
        const answered = await api("GET", `/sandboxes?${query}`, credentialRef);
        if (answered.status === "refused") return failed(answered.reason);
        if (answered.status !== "answered") return { status: "not-connected" };
        if (answered.httpStatus !== 200) return failed(`list-answered-${answered.httpStatus}`);
        const payload = json(answered);
        const sandboxes = isRecord(payload) ? payload.sandboxes : undefined;
        if (!Array.isArray(sandboxes)) return failed("list-unreadable");
        for (const sandbox of sandboxes) {
          const owned = ownedResource(sandbox, hostTag, credentialRef);
          if (owned !== undefined) resources.push(owned);
        }
        const pageInfo =
          isRecord(payload) && isRecord(payload.pageInfo) ? payload.pageInfo : undefined;
        const nextCursor = pageInfo?.nextCursor;
        if (typeof nextCursor !== "string" || nextCursor.length === 0) {
          return { status: "listed", resources };
        }
        cursor = nextCursor;
      }
      return failed("list-too-long");
    },
  };
  return provider;
}

function ownedResource(
  sandbox: unknown,
  hostTag: DesktopHostTag,
  credentialRef: DesktopCredentialRef,
): DesktopOwnedResource | undefined {
  if (!isRecord(sandbox) || !isRecord(sandbox.labels)) return undefined;
  const sandboxId = sandbox.id;
  if (typeof sandboxId !== "string" || !SANDBOX_ID.test(sandboxId)) return undefined;
  if (sandbox.state === "cancelled") return undefined;
  if (sandbox.labels[BOAT_HOST_LABEL_KEY] !== String(hostTag)) return undefined;
  const lease = sandbox.labels[BOAT_LEASE_LABEL_KEY];
  try {
    const leaseId = decodeDesktopLeaseId(lease);
    return { hostTag, handle: { leaseId, resource: sandboxId, credentialRef } };
  } catch {
    return undefined;
  }
}
