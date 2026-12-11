import type { LeasableDesktopProvider } from "@octant/contracts";

/**
 * Where computer use can act on this host. A Mac with a screen is a
 * destination of its own; a disposable desktop becomes one only once a thread
 * leases it, so a host whose only option is a desktop provider reports which
 * providers it could lease from rather than an available destination.
 */
export type ComputerUseDestinationReport =
  | {
      readonly status: "available";
      readonly kind: "macos-host";
      readonly leasable?: ReadonlyArray<LeasableDesktopProvider>;
    }
  | {
      readonly status: "leasable";
      readonly kind: "disposable-desktop";
      readonly leasable: ReadonlyArray<LeasableDesktopProvider>;
    }
  | { readonly status: "unavailable"; readonly kind: "no-destination" | "no-provider-configured" };

export type ComputerUseDestinationRefusal = {
  readonly status: "refused";
  readonly kind: "unavailable";
  readonly reason: "no-destination" | "no-provider-configured";
};

export function reportComputerUseDestination(input: {
  readonly platform: NodeJS.Platform;
  readonly hasScreen?: boolean;
  readonly leasable?: ReadonlyArray<LeasableDesktopProvider>;
}): ComputerUseDestinationReport {
  const leasable = input.leasable ?? [];
  if (input.platform === "darwin" && input.hasScreen !== false) {
    return leasable.length === 0
      ? { status: "available", kind: "macos-host" }
      : { status: "available", kind: "macos-host", leasable };
  }
  if (leasable.length > 0) return { status: "leasable", kind: "disposable-desktop", leasable };
  if (input.platform === "darwin") return { status: "unavailable", kind: "no-destination" };
  return { status: "unavailable", kind: "no-provider-configured" };
}

/** The providers a report says this host could lease from now; a Project's recipe may name only these. */
export function leasableProvidersOf(
  destination: ComputerUseDestinationReport,
): ReadonlyArray<LeasableDesktopProvider> {
  return destination.status === "unavailable" ? [] : (destination.leasable ?? []);
}

/**
 * The Mac runtime's refusal. A leasable provider is not a screen that runtime
 * can drive: until a send binds a lease, there is no destination.
 */
export function refuseComputerUseDestination(
  destination: ComputerUseDestinationReport,
): ComputerUseDestinationRefusal | undefined {
  if (destination.status === "available") return undefined;
  return {
    status: "refused",
    kind: "unavailable",
    reason: destination.status === "leasable" ? "no-destination" : destination.kind,
  };
}

export function isComputerUseDestinationRefusal(
  result: unknown,
): result is ComputerUseDestinationRefusal {
  if (typeof result !== "object" || result === null) return false;
  if (!("status" in result) || !("kind" in result) || !("reason" in result)) return false;
  return (
    result.status === "refused" &&
    result.kind === "unavailable" &&
    (result.reason === "no-destination" || result.reason === "no-provider-configured")
  );
}
