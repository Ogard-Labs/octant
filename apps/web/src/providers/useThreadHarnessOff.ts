import type { ProviderInstanceId } from "@octant/contracts/providers";
import { useContext } from "react";
import { useVisibleRefresh } from "../polling/useVisibleRefresh";
import { OctantHarnessOffContext } from "./octantHarnessOff";
import { octantHarnessOffMessage } from "./octantHarnessOffWords";

/** How often a thread that waits for Octant Harness asks whether it still is off. */
const READ_AGAIN_MS = 5_000;

/**
 * Why a thread on this account takes no message now. Undefined for an account
 * that Octant Harness doesn't keep back.
 */
export function useOctantHarnessOff(
  providerInstanceId: ProviderInstanceId | undefined,
): string | undefined {
  const { accounts, computer } = useContext(OctantHarnessOffContext);
  return providerInstanceId !== undefined && accounts.has(String(providerInstanceId))
    ? octantHarnessOffMessage(computer)
    : undefined;
}

/**
 * The same for an open thread, which asks again while it waits. `open` is false
 * for a thread that takes no message anyway (archived, marked Done, read only),
 * where nobody waits.
 */
export function useThreadHarnessOff(
  providerInstanceId: ProviderInstanceId | undefined,
  open: boolean,
): string | undefined {
  const reason = useOctantHarnessOff(providerInstanceId);
  useHarnessReadAgain(open && reason !== undefined);
  return reason;
}

/**
 * Keeps asking the thread's computer while the thread waits: the harness can
 * be turned on from any window, phone or browser, and nothing tells this one.
 */
export function useHarnessReadAgain(waits: boolean): void {
  const { readAgain } = useContext(OctantHarnessOffContext);
  useVisibleRefresh(waits ? readAgain : undefined, undefined, READ_AGAIN_MS);
}
