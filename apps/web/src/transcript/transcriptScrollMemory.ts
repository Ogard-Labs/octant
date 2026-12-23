import type { WorkspaceViewState, WorkspaceViewStore } from "../shell/workspaceViewState";

const positions = new Map<string, WorkspaceViewState>();

/** A session without a workspace store keeps the same small marks in memory only. */
export const transcriptScrollMemory: WorkspaceViewStore = {
  read: (key) => positions.get(key),
  write(key, value) {
    positions.delete(key);
    positions.set(key, value);
    if (positions.size > 16) {
      const oldest = positions.keys().next().value;
      if (oldest !== undefined) positions.delete(oldest);
    }
  },
};

/** Test seam: forget saved offsets so restoration cases start from an empty map. */
export function resetTranscriptScrollMemory(): void {
  positions.clear();
}
