/**
 * What stopping every agent of a thread does. The words name the waiting ones
 * where the surface that asks does not list them.
 */
export function stopAllConsequence(unlistedWaiting: number): string {
  const unlisted =
    unlistedWaiting === 0
      ? ""
      : unlistedWaiting === 1
        ? " That includes 1 that is waiting and not listed here."
        : ` That includes ${String(unlistedWaiting)} that are waiting and not listed here.`;
  return `They stop where they are.${unlisted} Work they have not reported yet is lost, and a stopped agent cannot be resumed.`;
}
