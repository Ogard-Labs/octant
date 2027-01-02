import type { ProviderInstanceId } from "@octant/contracts/providers";
import { useContext } from "react";
import { useVisibleRefresh } from "../polling/useVisibleRefresh";
import { OctantHarnessOffContext, useOctantHarnessOff } from "./octantHarnessOff";

/** How often a thread that waits for Octant Harness asks whether it still is off. */
const READ_AGAIN_MS = 5_000;

/**
 * Why a thread on this account takes no message now. While that is so it keeps
 * asking its computer: the harness can be turned on from any window, phone or
 * browser, and nothing tells this one. `open` is false for a thread that takes
 * no message anyway (archived, marked Done, read only), where nobody waits.
 */
export function useThreadHarnessOff(
  providerInstanceId: ProviderInstanceId | undefined,
  open: boolean,
): string | undefined {
  const reason = useOctantHarnessOff(providerInstanceId);
  const { readAgain } = useContext(OctantHarnessOffContext);
  const waits = open && reason !== undefined;
  useVisibleRefresh(waits ? readAgain : undefined, undefined, READ_AGAIN_MS);
  return reason;
}
