import { THREAD_REMOTE_ACTION } from "@octant/contracts/thread-protocol";
import type {
  DeviceAccessLevel,
  PairedDeviceLifetime,
  ProtocolRange,
} from "@octant/contracts/remote-access";

export const PAIRING_TICKET_TTL_MS = 5 * 60 * 1_000;
export const PAIRING_MAX_FAILED_ATTEMPTS = 5;
export const SESSION_IDLE_TTL_MS = 15 * 60 * 1_000;
export const SESSION_ABSOLUTE_TTL_MS = 12 * 60 * 60 * 1_000;
export const SESSION_ROTATION_INTERVAL_MS = 15 * 60 * 1_000;
export const REMOTE_REQUEST_CLOCK_SKEW_MS = 30 * 1_000;
export const DEVICE_LAST_SEEN_COARSEN_MS = 60 * 60 * 1_000;
export const REMOTE_DEVICE_SECURITY_FLOOR = 1;
export const DEVICE_LABEL_MAX_LENGTH = 128;

/** The port Settings suggests for a new private listener. */
export const SETTINGS_LISTENER_PORT = 13_774;
/** The port the command line and a server setup give a new private listener. */
export const COMMAND_LINE_LISTENER_PORT = 8_443;
/** The ports a computer listens on unless its person chose another. */
export const USUAL_LISTENER_PORTS = [SETTINGS_LISTENER_PORT, COMMAND_LINE_LISTENER_PORT] as const;

export type RemoteListenerAddressClass =
  | "loopback"
  | "lan-private"
  | "tailscale"
  | "public"
  | "invalid";

export function negotiateRemoteProtocol(input: {
  readonly server: ProtocolRange & { readonly securityFloor: number };
  readonly client: ProtocolRange & { readonly securityFloor: number };
}):
  | {
      readonly kind: "negotiated";
      readonly protocolVersion: number;
      readonly securityFloor: number;
    }
  | { readonly kind: "rejected"; readonly reason: "incompatible" | "security-floor" } {
  const minimum = Math.max(input.server.min, input.client.min);
  const maximum = Math.min(input.server.max, input.client.max);
  if (minimum > maximum) return { kind: "rejected", reason: "incompatible" };
  const securityFloor = Math.max(
    input.server.securityFloor,
    input.client.securityFloor,
    REMOTE_DEVICE_SECURITY_FLOOR,
  );
  if (securityFloor > maximum) return { kind: "rejected", reason: "security-floor" };
  return { kind: "negotiated", protocolVersion: maximum, securityFloor };
}

/**
 * The origin a private listener answers on. An IPv6 address must be bracketed
 * to be a valid URL authority, and the default HTTPS port is left out so the
 * host's bind comparison sees the same string everywhere it is built.
 */
export function remoteListenerOrigin(hostname: string, port: number): string {
  const host = hostname.includes(":") ? `[${hostname}]` : hostname;
  return `https://${host}${port === 443 ? "" : `:${port}`}`;
}

export function classifyRemoteListenerAddress(address: string): RemoteListenerAddressClass {
  const value = address.trim().toLowerCase();
  if (value === "" || value === "0.0.0.0" || value === "::") return "invalid";
  if (value === "127.0.0.1" || value === "::1" || value === "localhost") return "loopback";
  if (value.endsWith(".ts.net") || isTailscaleIpv4(value) || isTailscaleIpv6(value)) {
    return "tailscale";
  }
  if (isPrivateIpv4(value) || isPrivateIpv6(value)) return "lan-private";
  if (/^[a-z0-9.-]+$/.test(value) && !value.includes(".")) return "invalid";
  return "public";
}

/** The shape `os.networkInterfaces()` returns, reduced to what address finding reads. */
export type NetworkInterfaceMap = Readonly<
  Record<
    string,
    | ReadonlyArray<{
        readonly address: string;
        readonly family: string | number;
        readonly internal: boolean;
      }>
    | undefined
  >
>;

export interface PrivateListenerAddress {
  readonly address: string;
  readonly addressClass: "lan-private" | "tailscale";
}

/**
 * Every private LAN and Tailscale address this computer has, in interface
 * order, each once. Loopback, link-local and public addresses are never
 * listed: a link-local address names no route another device keeps, and the
 * listener serves only private addresses.
 */
export function privateListenerAddresses(
  interfaces: NetworkInterfaceMap,
): ReadonlyArray<PrivateListenerAddress> {
  const found = new Map<string, PrivateListenerAddress>();
  for (const entries of Object.values(interfaces)) {
    for (const entry of entries ?? []) {
      const address = entry.address.toLowerCase();
      if (entry.internal || address.includes("%") || isLinkLocalAddress(address)) continue;
      const addressClass = classifyRemoteListenerAddress(address);
      if (addressClass !== "lan-private" && addressClass !== "tailscale") continue;
      if (!found.has(address)) found.set(address, { address, addressClass });
    }
  }
  return [...found.values()];
}

function isLinkLocalAddress(address: string): boolean {
  return /^fe[89ab][0-9a-f]:/.test(address) || address.startsWith("169.254.");
}

export type RemoteActionDecision =
  | { readonly kind: "remote-approvable" }
  | { readonly kind: "local-host-required" }
  | { readonly kind: "rejected" };

const REMOTE_APPROVABLE_ACTIONS = new Set([
  THREAD_REMOTE_ACTION.sendText,
  THREAD_REMOTE_ACTION.interruptText,
  "thread.read-position.move",
  THREAD_REMOTE_ACTION.createArtifact,
  THREAD_REMOTE_ACTION.updateDocument,
  THREAD_REMOTE_ACTION.createCheckout,
  THREAD_REMOTE_ACTION.planCheckoutTurn,
  // Local servers: a remote client may observe classified user/dev servers and
  // open one
  // through the existing Browser authority, and may stop a server Octant itself
  // owns under the ordinary owned-process rule.
  THREAD_REMOTE_ACTION.listServers,
  THREAD_REMOTE_ACTION.openServer,
  THREAD_REMOTE_ACTION.stopOwnedServer,
  "project.overview.read",
  // Language services: diagnostics and definitions for a checkout thread the device
  // already reaches, answered by a confined server. Starting a server that runs
  // the repository's own tooling is not a read and is not listed here.
  THREAD_REMOTE_ACTION.readLanguage,
  // Disposable desktops: any client that may open a checkout thread may watch and
  // operate the thread's leased desktop, which holds nothing of the host's.
  // Starting one that bills the person still needs that person's confirmation.
  THREAD_REMOTE_ACTION.operateDesktop,
  // Companion surfaces: a paired device may watch what the host is already
  // showing for a thread, and may act inside that view. Reading the browser's
  // observation, a simulator screenshot the Apple toolchain recorded, and a
  // terminal's output are all reads of state the host produced on its own.
  // `browser.interact` covers only gestures that land in the page the host
  // opened — pointing it elsewhere, typing into it, or opening and closing its
  // sessions are separate, host-only actions below.
  "browser.observe",
  "browser.interact",
  "simulator.observe",
  // A checkout thread's Simulator, driven as the thread's own pane drives it:
  // its destinations, builds and input. Every action still follows the
  // thread's access, so below Full access the device confirms it first.
  "simulator.operate",
  // Confirming, on the device's own screen, an action the device itself asked
  // for: the same one-use approval a window's native prompt mints, bound to
  // the device and to that exact effect. Read only never asks for one.
  THREAD_REMOTE_ACTION.approveOwnAction,
  "terminal.read",
  "automation.manage",
  // Ending an outside agent's grant: it only takes authority away, so the
  // person may do it from the phone that told them about the agent's work.
  "agent-access.revoke",
  // Answering an MCP tool prompt raised by the device's own turn, approve
  // once or deny. Remembering the answer for the Project stays with a local
  // window; the approval service refuses it from a paired device.
  "extension.tool-call.answer-once",
  "agent-run.request.answer-once",
  // Dictation: the device sends a clip it recorded on an explicit act, the
  // host transcribes it on its own Voice endpoint within the device's budget,
  // and the text lands in the device's draft. Nothing is sent for it.
  "speech.transcribe",
  "preview.open-authorized",
  "settings.read-non-secret",
  "provider.list-models",
  "usage.spend-ceiling.read",
  // Signing a connector in or out, and a connector's own operations (a Linear
  // issue created, say): changes made through a connector the host already
  // has, which a device the hub introduced may confirm. Not a read.
  "integration.command",
]);

/**
 * The catalogue's reads: what a device at `read-only` may do (maintainer
 * decision, 2026-11-22). Each reads state the host already holds and changes
 * nothing. Left out on purpose: `code.local-servers.list`, whose route also
 * opens and stops servers, and `speech.transcribe`, which spends the host's
 * Voice budget and writes a draft.
 */
const REMOTE_READ_ACTIONS = new Set([
  "project.overview.read",
  THREAD_REMOTE_ACTION.readLanguage,
  "browser.observe",
  "simulator.observe",
  "terminal.read",
  "preview.open-authorized",
  "settings.read-non-secret",
  "provider.list-models",
  "usage.spend-ceiling.read",
]);
/**
 * What a device at `read-only` may do beyond the reads: acts that only take
 * authority away. Ending an outside agent's grant is one, so a person can stop
 * an agent from any paired device, a watching one included (maintainer
 * decision, 2026-11-26).
 */
const REMOTE_AUTHORITY_REDUCING_ACTIONS = new Set(["agent-access.revoke"]);
/**
 * What a device at `read-only` may also do: record what the person looked at.
 * Moving the read position changes no thread, turn or authority (maintainer
 * decision, 2026-12-13).
 */
const REMOTE_OWN_ATTENTION_ACTIONS = new Set(["thread.read-position.move"]);
/**
 * What only the host's own person does: at a local window, or on a device they
 * paired. The comments below say "stays on the host" of the sessions this list
 * still holds: a device the hub's roster introduced, an agent grant, and any
 * pairing that is not proved.
 */
const LOCAL_HOST_ACTIONS = new Set([
  "desktop.enable-listener",
  "desktop.disable-listener",
  "desktop.approve-device",
  "desktop.revoke-device",
  "desktop.revoke-all-devices",
  "desktop.rotate-host-key",
  "desktop.open-native-picker",
  "desktop.issue-local-approval",
  "desktop.bridge.invoke",
  "desktop.listener.configure",
  "desktop.device.rename",
  // Choosing how much a paired device may do, and pausing remote access. A
  // device below Full is not the host's person, so it can never raise itself.
  "desktop.device.set-access-level",
  "desktop.remote-access.pause",
  "provider.credentials.write",
  "provider.credentials.read",
  // Making or widening an outside agent's grant, its connection codes and
  // keys: the person's own act, from a local window or a device they paired.
  "agent-access.manage",
  "provider.oauth.acknowledge-terms",
  "provider.oauth.begin",
  "provider.oauth.refresh",
  "provider.oauth.sign-out",
  "extension.install",
  "extension.trust",
  "project.root.bind",
  "project.root.relink",
  THREAD_REMOTE_ACTION.rememberFullAccess,
  THREAD_REMOTE_ACTION.openExternalEditor,
  // Local servers: stopping a leftover the user did not start through Octant
  // signals a process outside Octant's ownership, so only the host's own
  // person does it, at a window or on a device they paired.
  THREAD_REMOTE_ACTION.stopLeftoverServer,
  // Opening, navigating, closing, or typing into the host's browser is driving
  // the host rather than watching it, and terminal input runs commands there,
  // so both stay with the host's own person, at a window or on a device they
  // paired, and are refused to every other device.
  "browser.session.manage",
  "terminal.write",
  "host-key.rotate",
  "host.service.start",
  "host.service.stop",
  // Refusing new turns before an update stops the host, and is the person's
  // to start as stopping is.
  "host.service.drain",
  "host.service.restart",
  // Asking this host to check and apply a newer signed release of Octant.
  // Only the host's own person (a local window or a person-paired Full device)
  // may request it; lower access levels, hub-introduced devices, agents, and
  // peers are refused.
  "host.service.update",
  "host.service.enable",
  "host.service.disable",
  "host.service.status",
  "host.service.logs",
  "host.service.memory-limits",
  "host.store.backup",
  "host.store.restore",
  "host.store.retention",
  "host.store.purge",
  "host.store.data-map",
  "host.store.export",
  "host.store.spend-ceiling",
  "diagnostics.export",
  // Taking a thread's outside-content mark away records that a person read
  // what the thread took in, and reopens every gate the mark was holding.
  "thread.external-content.clear",
]);

export function classifyRemoteAction(action: string): RemoteActionDecision {
  if (REMOTE_APPROVABLE_ACTIONS.has(action)) return { kind: "remote-approvable" };
  if (LOCAL_HOST_ACTIONS.has(action)) return { kind: "local-host-required" };
  return { kind: "rejected" };
}

/**
 * `person-paired-device` is a device the host's own person paired at Full: it
 * is that person, and passes wherever a local window passes (maintainer
 * decisions, 2026-11-12 and 2026-11-22). `remote-device` is every other
 * authenticated device session (a device the person paired at a narrower
 * level, a device the hub's roster introduced, an agent grant, a principal
 * whose pairing is not proved) and stays held to the remote action catalogue.
 */
export type PrincipalKind = "local-window" | "person-paired-device" | "remote-device";

/** Whether the principal is the host's own person, at the machine or on a device they paired. */
export function actsAsHostPerson(principalKind: PrincipalKind): boolean {
  return principalKind === "local-window" || principalKind === "person-paired-device";
}

/**
 * The class a device is judged by, from the host's own record of it: who let
 * it on and, for a device the person paired, the level they chose. Only a
 * person-approved device at Full (or with no level recorded, as every pairing
 * before levels) is the person; a hub-introduced device stays restricted
 * whatever level a record might carry.
 */
export function admittedDeviceAuthorityKind(device: {
  readonly admittedBy?: "host-person" | "hub-roster" | undefined;
  readonly accessLevel?: DeviceAccessLevel | undefined;
}): PrincipalKind {
  return device.admittedBy === "host-person" &&
    (device.accessLevel === undefined || device.accessLevel === "full")
    ? "person-paired-device"
    : "remote-device";
}

export type PrincipalActionDecision =
  | { readonly kind: "allow" }
  | {
      readonly kind: "deny";
      readonly reason:
        | "unknown-action"
        | "local-host-required"
        | "access-level"
        | "principal-laundering"
        | "remote-cannot-mint-local-receipt";
    };

/**
 * Principal-aware least-authority gate. Unknown actions fail closed. No device
 * becomes a local window or mints a native or local receipt: those need the
 * desktop bridge, which only a window on the host holds.
 */
export function authorizePrincipalAction(input: {
  readonly principalKind: PrincipalKind;
  readonly action: string;
  readonly requestedPrincipalKind?: PrincipalKind;
  /** A paired device's level; `read-only` narrows the catalogue to its reads. */
  readonly accessLevel?: DeviceAccessLevel;
}): PrincipalActionDecision {
  if (
    input.requestedPrincipalKind !== undefined &&
    input.requestedPrincipalKind !== input.principalKind
  ) {
    return { kind: "deny", reason: "principal-laundering" };
  }

  // Explicit laundering / receipt-mint attempts.
  if (
    input.principalKind !== "local-window" &&
    (input.action === "desktop.issue-local-approval" ||
      input.action === "desktop.bridge.invoke" ||
      input.action === "principal.upgrade-to-local-window")
  ) {
    return { kind: "deny", reason: "remote-cannot-mint-local-receipt" };
  }

  const classification = classifyRemoteAction(input.action);
  if (classification.kind === "rejected") {
    return { kind: "deny", reason: "unknown-action" };
  }
  const narrowed = input.accessLevel !== undefined && input.accessLevel !== "full";
  if (
    classification.kind === "local-host-required" &&
    (narrowed || !actsAsHostPerson(input.principalKind))
  ) {
    return { kind: "deny", reason: "local-host-required" };
  }
  if (
    input.accessLevel === "read-only" &&
    !REMOTE_READ_ACTIONS.has(input.action) &&
    !REMOTE_AUTHORITY_REDUCING_ACTIONS.has(input.action) &&
    !REMOTE_OWN_ATTENTION_ACTIONS.has(input.action)
  ) {
    return { kind: "deny", reason: "access-level" };
  }
  return { kind: "allow" };
}

/**
 * Who may pause or resume remote access. A local window does either. A device
 * acting as the person may pause it, which ends its own access too, but cannot
 * resume it: a paused host refuses every paired device, so resuming is the
 * person's at the machine.
 */
export function authorizeRemoteAccessPause(input: {
  readonly principalKind: PrincipalKind;
  readonly paused: boolean;
}):
  | { readonly kind: "allow" }
  | { readonly kind: "deny"; readonly reason: "local-host-required" | "local-window-required" } {
  if (input.principalKind === "local-window") return { kind: "allow" };
  if (input.principalKind !== "person-paired-device") {
    return { kind: "deny", reason: "local-host-required" };
  }
  return input.paused ? { kind: "allow" } : { kind: "deny", reason: "local-window-required" };
}

export interface PairingClaimState {
  readonly state: "pending" | "approved" | "denied" | "expired";
  readonly claimState: "unclaimed" | "claimed";
  readonly attempts: number;
  readonly now: number;
  readonly expiresAt: number;
  readonly proofMatches: boolean;
}

export function evaluatePairingClaim(input: PairingClaimState):
  | { readonly kind: "claimed"; readonly attempts: number }
  | {
      readonly kind: "rejected";
      readonly reason:
        | "expired"
        | "attempt-limit"
        | "already-consumed"
        | "already-claimed"
        | "invalid-proof";
      readonly attempts?: number;
    } {
  if (input.state !== "pending") return { kind: "rejected", reason: "already-consumed" };
  if (input.now >= input.expiresAt) return { kind: "rejected", reason: "expired" };
  if (input.claimState === "claimed") return { kind: "rejected", reason: "already-claimed" };
  if (input.attempts >= PAIRING_MAX_FAILED_ATTEMPTS) {
    return { kind: "rejected", reason: "attempt-limit", attempts: input.attempts };
  }
  if (!input.proofMatches) {
    const attempts = input.attempts + 1;
    if (attempts >= PAIRING_MAX_FAILED_ATTEMPTS) {
      return { kind: "rejected", reason: "attempt-limit", attempts };
    }
    return { kind: "rejected", reason: "invalid-proof", attempts };
  }
  return { kind: "claimed", attempts: input.attempts };
}

const DEVICE_LABEL_PATTERN = /^[\p{L}\p{N}][\p{L}\p{N} .'_-]{0,127}$/u;

export function normalizeDeviceLabel(
  value: string,
):
  | { readonly kind: "accepted"; readonly deviceLabel: string }
  | { readonly kind: "rejected"; readonly reason: "invalid-label" } {
  const deviceLabel = value.trim();
  if (
    deviceLabel.length === 0 ||
    deviceLabel.length > DEVICE_LABEL_MAX_LENGTH ||
    !DEVICE_LABEL_PATTERN.test(deviceLabel) ||
    deviceLabel.includes("/") ||
    deviceLabel.includes("\\") ||
    // oxlint-disable-next-line no-control-regex -- rejects ASCII control bytes in device labels.
    /[\u0000-\u001f\u007f]/.test(deviceLabel)
  ) {
    return { kind: "rejected", reason: "invalid-label" };
  }
  return { kind: "accepted", deviceLabel };
}

const DAY_MS = 24 * 60 * 60 * 1_000;

const PAIRED_DEVICE_LIFETIME_MS: Readonly<Record<Exclude<PairedDeviceLifetime, "never">, number>> =
  {
    "7-days": 7 * DAY_MS,
    "30-days": 30 * DAY_MS,
    "90-days": 90 * DAY_MS,
    "1-year": 365 * DAY_MS,
  };

/**
 * The deadline a registration that never expires records: the latest instant
 * an ISO timestamp can state, so every reader that compares the stored
 * deadline with the clock reads it as current without a special case.
 */
export const NEVER_EXPIRES_AT_MS = Date.parse("9999-12-31T23:59:59.999Z");

/**
 * When a paired device stops being paired: its pairing time plus the length
 * the person chose. The deadline is counted from pairing alone; using the
 * device does not move it (a device's last-seen time is not refreshed).
 */
export function deviceRegistrationDeadline(input: {
  readonly createdAt: number;
  readonly lifetime: PairedDeviceLifetime;
}): number {
  if (input.lifetime === "never") return NEVER_EXPIRES_AT_MS;
  return input.createdAt + PAIRED_DEVICE_LIFETIME_MS[input.lifetime];
}

/**
 * The deadline a registration takes when the person changes how long a paired
 * device stays paired (maintainer decision, 2026-11-13). Only a registration
 * that is still current moves: an active one before its deadline takes its
 * pairing time plus the new length, which can already be past (it expires at
 * once) or never. A revoked or expired registration, or one already past its
 * deadline, keeps it, so a longer setting never revives a lapsed pairing.
 */
export function retimeDeviceRegistration(input: {
  readonly state: "active" | "revoked" | "expired";
  readonly now: number;
  readonly createdAt: number;
  readonly expiresAt: number;
  readonly lifetime: PairedDeviceLifetime;
}): { readonly kind: "unchanged" } | { readonly kind: "retimed"; readonly expiresAt: number } {
  if (input.state !== "active" || input.now >= input.expiresAt) return { kind: "unchanged" };
  const expiresAt = deviceRegistrationDeadline(input);
  return expiresAt === input.expiresAt ? { kind: "unchanged" } : { kind: "retimed", expiresAt };
}

export function evaluateDeviceRegistration(input: {
  readonly state: "active" | "revoked" | "expired";
  readonly now: number;
  readonly expiresAt: number;
}):
  | { readonly kind: "active" }
  | { readonly kind: "expired"; readonly reason: "registration-expired" }
  | { readonly kind: "rejected"; readonly reason: "revoked" | "already-expired" } {
  if (input.state === "revoked") return { kind: "rejected", reason: "revoked" };
  if (input.state === "expired") return { kind: "rejected", reason: "already-expired" };
  if (!Number.isFinite(input.expiresAt) || input.now >= input.expiresAt) {
    return { kind: "expired", reason: "registration-expired" };
  }
  return { kind: "active" };
}

export function evaluateSession(input: {
  readonly now: number;
  readonly issuedAt: number;
  readonly idleExpiresAt: number;
  readonly absoluteExpiresAt: number;
}):
  | { readonly kind: "active"; readonly rotate: boolean }
  | {
      readonly kind: "expired";
      readonly reason: "idle-expiry" | "absolute-expiry" | "clock-skew";
    } {
  if (input.now < input.issuedAt) {
    return { kind: "expired", reason: "clock-skew" };
  }
  if (input.now >= input.absoluteExpiresAt) {
    return { kind: "expired", reason: "absolute-expiry" };
  }
  if (input.now >= input.idleExpiresAt) return { kind: "expired", reason: "idle-expiry" };
  return {
    kind: "active",
    rotate: input.now - input.issuedAt >= SESSION_ROTATION_INTERVAL_MS,
  };
}

// A decimal octet without leading zeros. A URL parser and the system resolver
// read `010` as octal 8, so a zero-padded address names a different host there
// than here; it is refused rather than judged by its decimal reading.
const CANONICAL_IPV4_OCTET = /^(?:0|[1-9][0-9]{0,2})$/;

function isPrivateIpv4(value: string): boolean {
  const octets = value.split(".");
  if (octets.length !== 4 || octets.some((octet) => !CANONICAL_IPV4_OCTET.test(octet)))
    return false;
  const parts = octets.map(Number);
  const [first, second] = parts;
  if (parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
    return false;
  }
  return (
    first === 10 ||
    (first === 172 && second !== undefined && second >= 16 && second <= 31) ||
    (first === 192 && second === 168)
  );
}

function isTailscaleIpv4(value: string): boolean {
  const octets = value.split(".");
  if (octets.length !== 4 || octets.some((octet) => !CANONICAL_IPV4_OCTET.test(octet)))
    return false;
  const parts = octets.map(Number);
  const [first, second] = parts;
  return (
    parts.every((part) => Number.isInteger(part) && part >= 0 && part <= 255) &&
    first === 100 &&
    second !== undefined &&
    second >= 64 &&
    second <= 127
  );
}

function isPrivateIpv6(value: string): boolean {
  const first = ipv6Groups(value)?.[0];
  if (first === undefined) return false;
  // Unique local fc00::/7 and link-local fe80::/10, judged on the expanded
  // first group: a text prefix would let `fd::1` (00fd::1) or `fe8::1` pass.
  return (first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80;
}

function isTailscaleIpv6(value: string): boolean {
  const groups = ipv6Groups(value);
  return (
    groups !== undefined && groups[0] === 0xfd7a && groups[1] === 0x115c && groups[2] === 0xa1e0
  );
}

/**
 * One form for a Tailscale address literal, so an address the person typed
 * and the one a socket reports compare equal: IPv4 as written (also when a
 * socket reports it IPv4-mapped, `::ffff:100.x.y.z`), IPv6 as its eight
 * groups. Undefined for anything that is not a Tailscale address literal,
 * including a `*.ts.net` name.
 */
export function tailscaleAddressKey(address: string): string | undefined {
  const value = address.trim().toLowerCase();
  const ipv4 = value.startsWith("::ffff:") ? value.slice("::ffff:".length) : value;
  if (isTailscaleIpv4(ipv4)) return ipv4;
  if (!isTailscaleIpv6(value)) return undefined;
  return ipv6Groups(value)
    ?.map((group) => group.toString(16))
    .join(":");
}

/** The eight 16-bit groups of an IPv6 literal, or nothing when it is not one. */
function ipv6Groups(value: string): ReadonlyArray<number> | undefined {
  const compressionIndex = value.indexOf("::");
  if (compressionIndex !== -1 && value.indexOf("::", compressionIndex + 2) !== -1) return undefined;
  const halves = compressionIndex === -1 ? [value, ""] : value.split("::");
  const left = halves[0] ?? "";
  const right = halves[1] ?? "";
  const leftGroups = left === "" ? [] : left.split(":");
  const rightGroups = right === "" ? [] : right.split(":");
  const written = [...leftGroups, ...rightGroups];
  if (written.some((group) => !/^[0-9a-f]{1,4}$/.test(group))) return undefined;
  if (compressionIndex === -1 ? written.length !== 8 : written.length >= 8) return undefined;
  const parse = (group: string) => Number.parseInt(group, 16);
  return [
    ...leftGroups.map(parse),
    ...Array.from({ length: 8 - written.length }, () => 0),
    ...rightGroups.map(parse),
  ];
}
