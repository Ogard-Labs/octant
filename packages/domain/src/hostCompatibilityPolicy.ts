import { decodeAppVersion } from "@octant/contracts/app-updates";
import { compareAppVersions } from "./appUpdatePolicy";
import type {
  HostUpdateCapabilities,
  HostUpdateManagementSnapshot,
} from "@octant/contracts/host-update";

export const CURRENT_MANAGEMENT_API_VERSION = 1;
export const MIN_MANAGEMENT_API_VERSION = 1;

export const UPDATE_CLIENT_MESSAGE =
  "This computer needs a newer Octant client. Update this client first, then reconnect.";
export const MANUAL_HOST_UPDATE_MESSAGE =
  "This version of Octant cannot update over the paired connection. Run octant update on the remote computer, then reconnect.";
export const UNKNOWN_HOST_PROTOCOL_MESSAGE =
  "Octant could not verify this computer's protocol versions. Check both versions before trying again.";

export type HostCompatibilityOutcome =
  | { readonly kind: "refused-identity-mismatch"; readonly message: string }
  | { readonly kind: "refused-revoked"; readonly message: string }
  | { readonly kind: "refused-unauthorized"; readonly message: string }
  | { readonly kind: "compatible" }
  | { readonly kind: "work-incompatible-management-supported"; readonly message: string }
  | { readonly kind: "client-too-old"; readonly message: string }
  | { readonly kind: "host-too-old-ssh-available"; readonly message: string }
  | { readonly kind: "host-too-old-manual"; readonly command: string; readonly message: string }
  | { readonly kind: "unsupported-management-protocol"; readonly message: string }
  | { readonly kind: "unknown-protocol"; readonly message: string };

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
  if (!input.authorizedForUpdate) {
    return {
      kind: "refused-unauthorized",
      message: "This device needs Full access to manage updates on this computer.",
    };
  }

  const clientMin = input.clientMinWireVersion ?? input.clientWireVersion;
  const clientMax = input.clientMaxWireVersion ?? input.clientWireVersion;
  const caps = input.hostCapabilities;
  const hostMin =
    input.hostMinWireVersion ??
    (caps === undefined ? input.hostWireVersion : parseWire(caps.minWireVersion));
  const hostMax =
    input.hostMaxWireVersion ??
    (caps === undefined ? input.hostWireVersion : parseWire(caps.maxWireVersion));
  const wire = parseWire(caps?.wireVersion);
  if (
    hostMin === undefined ||
    hostMax === undefined ||
    hostMin > hostMax ||
    (caps !== undefined &&
      (wire === undefined ||
        wire < hostMin ||
        wire > hostMax ||
        caps.minManagementApiVersion > caps.managementApiVersion))
  ) {
    return { kind: "unknown-protocol", message: UNKNOWN_HOST_PROTOCOL_MESSAGE };
  }

  if (clientMax < hostMin) {
    return { kind: "client-too-old", message: UPDATE_CLIENT_MESSAGE };
  }

  // A shared work version alone says nothing about the update protocol.
  const management = input.clientManagementApiVersion ?? CURRENT_MANAGEMENT_API_VERSION;
  if (caps !== undefined && management < caps.minManagementApiVersion) {
    return {
      kind: "unsupported-management-protocol",
      message:
        "This computer requires a newer update management protocol. Update this Octant client first, then reconnect.",
    };
  }
  if (caps === undefined || management <= caps.managementApiVersion) {
    if (hostMax >= clientMin) return { kind: "compatible" };
    if (caps?.canSelfUpdate && caps.canCheck) {
      return {
        kind: "work-incompatible-management-supported",
        message: "Update the remote computer to reconnect. You can install the update from here.",
      };
    }
  }

  if (
    caps !== undefined &&
    (caps.hostKind === "desktop" || (!caps.canSelfUpdate && caps.skipReason !== undefined))
  ) {
    return {
      kind: "unsupported-management-protocol",
      message: caps.skipReason ?? "Update the Octant desktop app on that computer, then reconnect.",
    };
  }
  if (input.hasVerifiedSshRoute) {
    return {
      kind: "host-too-old-ssh-available",
      message:
        "Use your verified SSH connection to run octant update on that computer, then reconnect.",
    };
  }
  return {
    kind: "host-too-old-manual",
    command: "octant update",
    message: MANUAL_HOST_UPDATE_MESSAGE,
  };
}

/** Only for capabilities returned by the authenticated host update route. */
export function classifyAuthenticatedHostUpdate(
  hostCapabilities: HostUpdateCapabilities,
  workIncompatible = false,
): HostCompatibilityOutcome {
  const outcome = classifyHostCompatibility({
    clientWireVersion: 1,
    hostCapabilities,
    identityVerified: true,
    authorizedForUpdate: true,
    revoked: false,
    hasVerifiedSshRoute: false,
  });
  // A conflicting report must not turn a rejected connection into a working one.
  return workIncompatible && outcome.kind === "compatible"
    ? { kind: "unknown-protocol", message: UNKNOWN_HOST_PROTOCOL_MESSAGE }
    : outcome;
}

/** Reassess the offer the person saw before issuing a start, even after a silent renewal. */
export function hostUpdateOfferRefusal(
  reviewed: HostUpdateManagementSnapshot,
  fresh: HostUpdateManagementSnapshot,
  target: string,
  requestId: string | undefined,
  workIncompatible = false,
): string | undefined {
  const compatibility = classifyAuthenticatedHostUpdate(fresh.capabilities, workIncompatible);
  if (
    compatibility.kind !== "compatible" &&
    compatibility.kind !== "work-incompatible-management-supported"
  )
    return compatibility.message;
  const { status, capabilities, policy } = fresh;
  // An exact target is part of the confirmation, never permission to downgrade.
  try {
    if (compareAppVersions(decodeAppVersion(target), decodeAppVersion(fresh.runningVersion)) <= 0)
      return "Only a newer release can be installed as an update.";
  } catch {
    return "Octant could not verify the offered version. Check for updates again.";
  }
  const sameOffer =
    status.state === "update-available"
      ? status.toVersion === target &&
        status.fromVersion === fresh.runningVersion &&
        status.requestId === requestId &&
        (status.ring === undefined || status.ring === policy.ring)
      : status.state === "idle" && requestId === undefined && fresh.availableVersion === target;
  if (
    !sameOffer ||
    !capabilities.canSelfUpdate ||
    !capabilities.canCheck ||
    capabilities.hostKind !== reviewed.capabilities.hostKind ||
    fresh.runningVersion !== reviewed.runningVersion ||
    policy.ring !== reviewed.policy.ring ||
    policy.mode === "pinned" ||
    policy.pinnedVersion !== undefined ||
    fresh.quarantinedVersions.includes(target)
  )
    return "The update offer changed. Check for updates again.";
  return undefined;
}

function parseWire(value: string | undefined): number | undefined {
  if (value === undefined || !/^\d+$/.test(value)) return undefined;
  const n = Number(value);
  return Number.isSafeInteger(n) && n >= 0 ? n : undefined;
}
