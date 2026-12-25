import type { PermissionMode, ProjectId, WorkAccess } from "@octant/contracts";
import { useContext, useSyncExternalStore } from "react";
import { GuardrailDefaultsContext } from "../code/GuardrailLevelIndicator";
import { workAccessOfMode, workModeOf } from "./workPermissionModes";

/**
 * The level the person chose for the Work thread they are about to start, and
 * the Project they chose it in: in another Project the thread starts at that
 * Project's own level. The window holds one Work draft, so it holds one choice,
 * and lets go of it with the draft.
 */
interface DraftWorkAccess {
  readonly projectId: ProjectId | undefined;
  readonly access: WorkAccess;
}

let chosen: DraftWorkAccess | undefined;
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function choose(next: DraftWorkAccess | undefined): void {
  chosen = next;
  for (const listener of listeners) listener();
}

export function chooseDraftWorkMode(projectId: ProjectId | undefined, mode: PermissionMode): void {
  choose({ projectId, access: workAccessOfMode(mode) });
}

export function clearDraftWorkAccess(): void {
  if (chosen !== undefined) choose(undefined);
}

/** The level a creation command carries, or nothing where the host's default decides. */
export function draftWorkAccessToSend(projectId: ProjectId | undefined): WorkAccess | undefined {
  return chosen !== undefined && String(chosen.projectId) === String(projectId)
    ? chosen.access
    : undefined;
}

/**
 * The level the new thread starts at: the person's choice, else the Project's
 * own, else the default for Work. Undefined until the host has said what that
 * default is, so the composer never names a level the thread will not have.
 */
export function useDraftWorkMode(projectId: ProjectId | undefined): PermissionMode | undefined {
  const defaults = useContext(GuardrailDefaultsContext);
  const read = () => draftWorkAccessToSend(projectId);
  const access = useSyncExternalStore(subscribe, read, read);
  if (access !== undefined) return workModeOf(access);
  return defaults?.projectModes.get(String(projectId)) ?? defaults?.work;
}
