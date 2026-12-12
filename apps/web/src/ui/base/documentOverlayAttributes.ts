import { useLayoutEffect } from "react";

export type DocumentOverlayFlag =
  | "octantSheetMounted"
  | "octantSheetOpen"
  | "octantDialogOpen"
  | "octantAppBackdrop";

const counts = new Map<DocumentOverlayFlag, number>();

function acquire(flag: DocumentOverlayFlag): void {
  const next = (counts.get(flag) ?? 0) + 1;
  counts.set(flag, next);
  if (next === 1 && typeof document !== "undefined") {
    document.documentElement.dataset[flag] = "true";
  }
}

function release(flag: DocumentOverlayFlag): void {
  const current = counts.get(flag) ?? 0;
  if (current <= 1) {
    counts.delete(flag);
    if (typeof document !== "undefined") {
      delete document.documentElement.dataset[flag];
    }
    return;
  }
  counts.set(flag, current - 1);
}

/**
 * Mirrors active sheet, dialog, and backdrop presence onto `<html>` as O(1)
 * `data-*` flags so stylesheet rules avoid root-level `:has(...)` scans on
 * every DOM mutation. Ref-counted so nested modals stay active until the last
 * one closes.
 */
export function useDocumentOverlayFlag(flag: DocumentOverlayFlag, active: boolean): void {
  useLayoutEffect(() => {
    if (!active) return undefined;
    acquire(flag);
    return () => release(flag);
  }, [flag, active]);
}
