import type { CodeOwnerMergeUnlockRefusal } from "@octant/contracts";

/**
 * Why nothing merged on a computer with an older Octant that still asks for an
 * owner unlock before a phone or browser merges. No client gives one any more.
 */
export function ownerMergeUnlockCopy(_outcome: CodeOwnerMergeUnlockRefusal): string {
  return "That computer has an older Octant that asks for an owner unlock first. Merge in its own window, or update Octant there. Nothing merged.";
}
