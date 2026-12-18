import type { HostUpdateCapabilities } from "@octant/contracts/host-update";

export const CURRENT_MANAGEMENT_API_VERSION = 1;
export const MIN_MANAGEMENT_API_VERSION = 1;

export type HostCompatibilityOutcome =
  | { readonly kind: "refused-identity-mismatch"; readonly message: string }
  | { readonly kind: "refused-revoked"; readonly message: string }
  | { readonly kind: "refused-unauthorized"; readonly message: string }
  | { readonly kind: "compatible" }
  | { readonly kind: "work-incompatible-management-supported"; readonly message: string }
  | { readonly kind: "client-too-old"; readonly message: string }
  | { readonly kind: "host-too-old-ssh-available"; readonly message: string }
  | { readonly kind: "host-too-old-manual"; readonly command: string; readonly message: string }
  | { readonly kind: "unknown-protocol"; readonly command: string; readonly message: string };

export interface HostCompatibilityInput {
  readonly clientWireVersion: number;
  readonly clientMinWireVersion?: number;
  readonly clientMaxWireVersion?: number;
  readonly clientManagementApiVersion?: number;
  readonly hostWireVersion?: number;
  readonly hostMinWireVersion?: number;
  readonly hostMaxWireVersion?: number;
  readonly hostCapabilities?: HostUpdateCapabilities;
  readonly identityVerified: boolean;
  readonly revoked: boolean;
  readonly authorizedForUpdate: boolean;
  readonly hasVerifiedSshRoute: boolean;
}

/**
 * Classifies compatibility between a client and a paired host, distinguishing
 * normal work-protocol compatibility from the narrower host-management surface.
 * Identity, revocation, and update authorization always take precedence.
 */
export function classifyHostCompatibility(input: HostCompatibilityInput): HostCompatibilityOutcome {
  if (!input.identityVerified) {
    return {
      kind: "refused-identity-mismatch",
      message:
        "This computer's verified identity or TLS pin changed. Re-verify and re-pair it before updating.",
    };
  }
  if (input.revoked) {
    return {
      kind: "refused-revoked",
      message: "This device's pairing has been revoked by the target computer.",
    };
  }
  const clientMin = input.clientMinWireVersion ?? input.clientWireVersion;
  const clientMax = input.clientMaxWireVersion ?? input.clientWireVersion;
  const hostMin =
    input.hostMinWireVersion ??
    parseWire(input.hostCapabilities?.minWireVersion) ??
    input.hostWireVersion;
  const hostMax =
    input.hostMaxWireVersion ??
    parseWire(input.hostCapabilities?.maxWireVersion) ??
    input.hostWireVersion;

  if (hostMin === undefined || hostMax === undefined) {
    return {
      kind: "unknown-protocol",
      command: "octant update",
      message:
        "This computer did not report a recognizable protocol version. Check it locally and run `octant update`.",
    };
  }

  const workCompatible = clientMax >= hostMin && hostMax >= clientMin;
  if (workCompatible) {
    return { kind: "compatible" };
  }

  if (clientMax < hostMin) {
    return {
      kind: "client-too-old",
      message:
        "This Octant client is older than the target computer requires. Update this client first.",
    };
  }

  // Host is older than this client's work protocol.
  const mgmtClient = input.clientManagementApiVersion ?? CURRENT_MANAGEMENT_API_VERSION;
  const caps = input.hostCapabilities;
  if (
    caps !== undefined &&
    caps.canSelfUpdate &&
    mgmtClient >= caps.minManagementApiVersion &&
    mgmtClient <= caps.managementApiVersion
  ) {
    if (!input.authorizedForUpdate) {
      return {
        kind: "refused-unauthorized",
        message:
          "This computer needs an update, and this device does not have Full access to update it.",
      };
    }
    return {
      kind: "work-incompatible-management-supported",
      message:
        "Normal work cannot connect because this computer is outdated, but its authenticated update surface is compatible and can update it now.",
    };
  }

  if (input.hasVerifiedSshRoute) {
    return {
      kind: "host-too-old-ssh-available",
      message:
        "This computer is too old for remote recovery over its paired connection. Update it through your already-verified SSH connection.",
    };
  }

  return {
    kind: "host-too-old-manual",
    command: "octant update",
    message:
      "This computer is too old for remote recovery. Run `octant update` directly on it once, then manage it remotely.",
  };
}

function parseWire(value: string | undefined): number | undefined {
  if (value === undefined || !/^\d+$/.test(value)) return undefined;
  const n = Number(value);
  return Number.isSafeInteger(n) && n >= 0 ? n : undefined;
}
