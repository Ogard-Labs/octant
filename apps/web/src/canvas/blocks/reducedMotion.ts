import { useSyncExternalStore } from "react";

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

function subscribeReducedMotion(onChange: () => void): () => void {
  const cleanups: Array<() => void> = [];
  if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
    const query = window.matchMedia(REDUCED_MOTION_QUERY);
    query.addEventListener("change", onChange);
    cleanups.push(() => query.removeEventListener("change", onChange));
  }
  if (typeof MutationObserver !== "undefined" && typeof document !== "undefined") {
    const observer = new MutationObserver(onChange);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-octant-reduced-motion"],
    });
    cleanups.push(() => observer.disconnect());
  }
  return () => {
    for (const cleanup of cleanups) cleanup();
  };
}

function readReducedMotion(): boolean {
  if (
    typeof document !== "undefined" &&
    document.documentElement.dataset.octantReducedMotion === "true"
  ) {
    return true;
  }
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia(REDUCED_MOTION_QUERY).matches
  );
}

/** Whether the person asked for reduced motion, in Octant's settings or the system's. */
export function useReducedMotion(): boolean {
  return useSyncExternalStore(subscribeReducedMotion, readReducedMotion, () => false);
}
