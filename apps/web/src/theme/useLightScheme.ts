import { useSyncExternalStore } from "react";

/** Whether the window shows its light scheme, which picks a built-in picture's light print. */
export function useLightScheme(): boolean {
  return useSyncExternalStore(watchThemeMode, readLightScheme, () => false);
}

function watchThemeMode(onChange: () => void): () => void {
  if (typeof MutationObserver === "undefined") return () => undefined;
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-octant-theme-mode"],
  });
  return () => observer.disconnect();
}

function readLightScheme(): boolean {
  return document.documentElement.dataset.octantThemeMode === "light";
}
