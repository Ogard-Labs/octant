import { useSyncExternalStore } from "react";
import type { ProjectId } from "@octant/contracts/projects";

// A display preference for this installation. An existing folder Project keeps
// its host setting, which also participates in server policy.
const changed = "octant:project-developer-controls";

function subscribe(listener: () => void) {
  window.addEventListener(changed, listener);
  window.addEventListener("storage", listener);
  return () => {
    window.removeEventListener(changed, listener);
    window.removeEventListener("storage", listener);
  };
}

function key(id: ProjectId) {
  return "octant.project.developer-controls." + String(id);
}

export function useProjectDeveloperControls(id: ProjectId | undefined): boolean {
  return useSyncExternalStore(
    subscribe,
    () => {
      try {
        return id === undefined || globalThis.localStorage?.getItem(key(id)) !== "hidden";
      } catch {
        return true;
      }
    },
    () => true,
  );
}

export async function setProjectDeveloperControls(
  id: ProjectId,
  enabled: boolean,
): Promise<boolean> {
  try {
    if (enabled) globalThis.localStorage.removeItem(key(id));
    else globalThis.localStorage.setItem(key(id), "hidden");
    window.dispatchEvent(new Event(changed));
    return true;
  } catch {
    return false;
  }
}
