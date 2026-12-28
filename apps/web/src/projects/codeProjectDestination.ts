import { readThreadPreference } from "../threads/threadPreferenceMigration";
import type { ProjectId } from "@octant/contracts/projects";

export type CodeProjectDestination = "conversation" | "overview";

function storageKey(projectId: ProjectId): string {
  return `octant.thread.checkout.project-destination.${String(projectId)}`;
}

export function rememberedProjectDestination(
  projectId: ProjectId,
  fallback: CodeProjectDestination = "conversation",
): CodeProjectDestination {
  try {
    const stored = readThreadPreference(globalThis.localStorage, storageKey(projectId));
    if (stored === "overview" || stored === "conversation") return stored;
    return fallback;
  } catch {
    return fallback;
  }
}

export function rememberProjectDestination(
  projectId: ProjectId,
  destination: CodeProjectDestination,
): void {
  try {
    globalThis.localStorage?.setItem(storageKey(projectId), destination);
  } catch {
    // Opening either view still works when the window has no preference storage.
  }
}
