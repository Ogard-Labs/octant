import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { isIP } from "node:net";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import { Schema } from "effect";
import { AggregateId, ToolEgressLaunchId, type DesktopLeaseId } from "@octant/contracts";
import { canonicalToolEgressHost } from "@octant/domain/tool-egress-policy";
import {
  startToolEgressProxy,
  type ProviderRuntimeEgressDecider,
  type ToolEgressProxyOptions,
} from "../harness/nativeHarnessEgressProxy";
import { defaultResolveAll, isPrivateAddress } from "../harness/nativeHarnessWebFetch";
import { proxiedLaunchEnvironment } from "../process/proxiedNetworkEgress";
import type { EgressProxyEndpoint } from "../process/threadEgressPolicy";

const decodeAggregateId = Schema.decodeUnknownSync(AggregateId);
const decodeLaunchId = Schema.decodeUnknownSync(ToolEgressLaunchId);

/** Maximum `sun_path` budget leaving room for `egress-XXXXXX/proxy.sock` (~25 bytes). */
const MAX_SOCKET_PARENT_BYTES = 76;

/** Normalizes an IPv4 or IPv6 address (strips brackets, zone id, and IPv4-mapped prefix). */
export function normalizeIpAddress(raw: string): string {
  const unbracketed = raw.startsWith("[") && raw.endsWith("]") ? raw.slice(1, -1) : raw;
  const withoutZone = unbracketed.split("%")[0] ?? unbracketed;
  const lower = withoutZone.toLowerCase();
  if (lower.startsWith("::ffff:")) {
    const tail = lower.slice("::ffff:".length);
    if (isIP(tail) === 4) return tail;
  }
  return lower;
}

/** Collects every local address currently assigned to this host's network interfaces. */
export function collectHostInterfaceAddresses(): ReadonlySet<string> {
  const addresses = new Set<string>();
  const interfaces = networkInterfaces();
  for (const entries of Object.values(interfaces)) {
    if (entries === undefined) continue;
    for (const entry of entries) {
      if (entry.address.length > 0) {
        addresses.add(normalizeIpAddress(entry.address));
      }
    }
  }
  return addresses;
}

/**
 * Picks a `0700` parent directory short enough for an `AF_UNIX` socket path.
 * Uses `<leaseDirectory>/egress` when it fits inside the Unix socket length
 * bound and falls back to `tmpdir()` otherwise; `ToolEgressProxy` always
 * creates a fresh mode-`0700` child directory and removes it on `close`.
 */
function socketParentDirectory(preferredDirectory: string): string {
  const candidate = join(preferredDirectory, "egress");
  if (Buffer.byteLength(candidate, "utf8") <= MAX_SOCKET_PARENT_BYTES) {
    mkdirSync(candidate, { recursive: true, mode: 0o700 });
    return candidate;
  }
  return tmpdir();
}

export interface HostLocalDesktopEgressOptions {
  readonly parentDirectory: string;
  readonly leaseId: DesktopLeaseId;
  readonly endpoint?: "unix-socket" | "loopback";
  readonly resolveAll?: ToolEgressProxyOptions["resolveAll"];
  readonly connect?: ToolEgressProxyOptions["connect"];
  readonly hostAddresses?: () => ReadonlySet<string>;
}

export type HostLocalDesktopEgressStart =
  | {
      readonly status: "listening";
      readonly endpoint: EgressProxyEndpoint;
      readonly token: string;
      readonly env: Readonly<Record<string, string>>;
      readonly close: () => Promise<void>;
    }
  | { readonly status: "refused"; readonly reason: string };

const NOOP_RECORDS = {
  launchStarted: async () => ({ status: "appended" as const }),
  decisionsRecorded: async () => ({ status: "appended" as const }),
  launchSummarized: async () => ({ status: "appended" as const }),
};

/**
 * Starts the filtered outbound HTTP/HTTPS forward proxy for one host-local
 * Linux desktop lease (docs/design/disposable-desktops.md, Decision 5).
 *
 * The desktop stays inside its own `--unshare-all` network namespace with no
 * route to host loopback. Outbound requests travel through this proxy, which
 * refuses loopback, private, link-local, non-public, and this host's own
 * interface addresses at both decision and DNS-pinned resolution time.
 */
export async function startHostLocalDesktopEgress(
  options: HostLocalDesktopEgressOptions,
): Promise<HostLocalDesktopEgressStart> {
  const resolveUpstream = options.resolveAll ?? defaultResolveAll;
  const readHostAddresses = options.hostAddresses ?? collectHostInterfaceAddresses;
  const isBlockedAddress = (address: string): boolean => {
    const normalized = normalizeIpAddress(address);
    if (isPrivateAddress(normalized)) return true;
    return readHostAddresses().has(normalized);
  };

  const decider: ProviderRuntimeEgressDecider = {
    kind: "provider-runtime",
    decide: ({ host, port }) => {
      if (!Number.isInteger(port) || port < 1 || port > 65_535) {
        return { kind: "refuse", reason: "invalid-port" };
      }
      const canonical = canonicalToolEgressHost(host);
      if (canonical.kind === "name") {
        return {
          kind: "allow",
          host: canonical.host,
          port,
          ruleId: undefined,
          by: "project-rule",
        };
      }
      if (canonical.reason === "ip-literal") {
        const normalized = normalizeIpAddress(host.trim());
        if (isIP(normalized) !== 0 && !isBlockedAddress(normalized)) {
          return {
            kind: "allow",
            host: normalized,
            port,
            ruleId: undefined,
            by: "project-rule",
          };
        }
        return { kind: "refuse", reason: "private-destination" };
      }
      return { kind: "refuse", reason: canonical.reason };
    },
    privateAddressAllowed: () => false,
  };

  const guardedResolveAll = async (host: string): Promise<ReadonlyArray<string>> => {
    const normalized = normalizeIpAddress(host);
    const answers = isIP(normalized) !== 0 ? [normalized] : await resolveUpstream(host);
    if (answers.length === 0) return [];
    // Returning a loopback sentinel causes ToolEgressProxy to refuse the
    // request with `private-destination` (403) before dialing any upstream.
    if (answers.some((address) => isBlockedAddress(address))) {
      return ["127.0.0.1"];
    }
    return answers;
  };

  const leaseAggregate = decodeAggregateId(String(options.leaseId));
  const endpointRequest =
    options.endpoint === "loopback"
      ? ({ kind: "loopback" } as const)
      : ({
          kind: "unix-socket",
          parentDirectory: socketParentDirectory(options.parentDirectory),
        } as const);

  const started = await startToolEgressProxy({
    launch: {
      launchId: decodeLaunchId(randomUUID()),
      threadId: leaseAggregate,
      projectId: leaseAggregate,
    },
    taint: () => ({ threadTainted: false, parentTainted: false }),
    rules: () => [],
    clock: () => new Date().toISOString(),
    records: NOOP_RECORDS,
    endpoint: endpointRequest,
    decision: decider,
    blockAmbientPrivateAddresses: true,
    resolveAll: guardedResolveAll,
    ...(options.connect === undefined ? {} : { connect: options.connect }),
  });

  if (started.status !== "listening") {
    return { status: "refused", reason: started.reason };
  }
  const { proxy } = started;
  const endpoint: EgressProxyEndpoint =
    proxy.endpoint.kind === "loopback"
      ? { kind: "loopback", port: proxy.endpoint.port }
      : { kind: "unix-socket", path: proxy.endpoint.path };
  const baseEnv = proxiedLaunchEnvironment(endpoint, proxy.token);
  // Keep capsule-private loopback local so an explicitly approved lease-bound
  // dev-server preview on 127.0.0.1 inside the isolated namespace still works
  // when recipe network is allowed. Host loopback remains unreachable both
  // directly (private netns) and through this proxy (private-destination).
  const env: Readonly<Record<string, string>> = {
    ...baseEnv,
    NO_PROXY: "127.0.0.1,localhost,::1",
    no_proxy: "127.0.0.1,localhost,::1",
  };
  return {
    status: "listening",
    endpoint,
    token: proxy.token,
    env,
    close: async () => {
      await proxy.close().catch(() => undefined);
    },
  };
}
