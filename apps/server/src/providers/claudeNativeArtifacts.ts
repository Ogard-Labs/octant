import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type {
  ClaudeAuthentication,
  ProviderCapabilities,
  ProviderNativeArtifactsUnsupportedReason,
} from "@octant/contracts";

/**
 * The account's Claude artifacts, as its capability reports them: available
 * to its folder and checkout threads only on a claude.ai sign-in the person enabled
 * them for, on a host whose own switch does not keep them off.
 */
export function claudeNativeArtifactsSupport(input: {
  readonly authentication: ClaudeAuthentication;
  readonly artifactDelivery: boolean;
  readonly hostTrafficDisabled: boolean;
}): NonNullable<ProviderCapabilities["nativeArtifacts"]> {
  const reason: ProviderNativeArtifactsUnsupportedReason | undefined =
    input.authentication !== "subscription"
      ? "no-publishing-account"
      : input.hostTrafficDisabled
        ? "host-traffic-disabled"
        : !input.artifactDelivery
          ? "turned-off"
          : undefined;
  const support = reason === undefined ? "supported" : "unsupported";
  return {
    [THREAD_ROUTE.text]: "unsupported",
    [THREAD_ROUTE.folder]: support,
    [THREAD_ROUTE.checkout]: support,
    ...(reason === undefined ? {} : { unsupportedReason: reason }),
  };
}
