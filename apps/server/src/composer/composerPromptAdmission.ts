import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import type { ProjectId } from "@octant/contracts";
import { artifactKindForBlocks } from "@octant/domain";
import {
  admitComposerArtifactPrompt,
  composerArtifactCommandOpens,
  type ComposerArtifactAdmission,
} from "@octant/domain/composer-artifact-command";
import type { CanvasProjection } from "../canvas/canvasProjection";

export type ComposerPromptMode = ThreadRoute;

/**
 * The host's check of a message before any provider reads it: `/doc`,
 * `/sheet`, `/deck` and `/design` are Octant's commands, never a provider's,
 * whichever window, device or client sent them.
 */
export type ComposerPromptAdmit = (input: {
  readonly mode: ComposerPromptMode;
  readonly threadId: string;
  readonly prompt: string;
}) => ComposerArtifactAdmission;

/**
 * Reads a thread's own artifacts as the thread lists them, newest last, and
 * finds the newest one a bare command would open. A thread the host does not
 * know reads as unreadable, so a bare command on it is refused.
 */
export function createComposerPromptAdmission(deps: {
  readonly canvases: Pick<CanvasProjection, "byThread">;
  /** The thread's Project, null for a text thread without one, undefined for no such thread. */
  readonly threadProjectId: (
    mode: ComposerPromptMode,
    threadId: string,
  ) => ProjectId | null | undefined;
}): ComposerPromptAdmit {
  return ({ mode, threadId, prompt }) =>
    admitComposerArtifactPrompt(prompt, (command) => {
      const projectId = deps.threadProjectId(mode, threadId);
      if (projectId === undefined) throw new Error("The thread is not on this computer.");
      const owned = deps.canvases.byThread({ mode, threadId, projectId });
      // A text thread in a Project also keeps the Canvases it made before it
      // joined one, as its card list does.
      const earlier =
        mode === THREAD_ROUTE.text && projectId !== null
          ? deps.canvases.byThread({ mode: THREAD_ROUTE.text, threadId, projectId: null })
          : [];
      const entries = [...earlier, ...owned].sort((left, right) =>
        left.updatedAt < right.updatedAt ? -1 : left.updatedAt > right.updatedAt ? 1 : 0,
      );
      for (let index = entries.length - 1; index >= 0; index -= 1) {
        const entry = entries[index];
        if (entry === undefined) continue;
        const definition = entry.currentVersion.definition;
        if (composerArtifactCommandOpens(command, artifactKindForBlocks(definition.blocks))) {
          return { canvasId: String(entry.canvasId), title: definition.title };
        }
      }
      return undefined;
    });
}

type ComposerThreadRead = (
  threadId: string,
) => { readonly projectId?: ProjectId | undefined } | undefined;

/**
 * Where a thread of each mode keeps its Project, read from the mode's own
 * store; a text thread outside any Project answers null. A mode left out, an
 * id that does not decode, or a thread the store does not hold answers
 * undefined.
 */
export function composerThreadProjectId(sources: {
  readonly [THREAD_ROUTE.text]?: ComposerThreadRead;
  readonly [THREAD_ROUTE.folder]?: ComposerThreadRead;
  readonly [THREAD_ROUTE.checkout]?: ComposerThreadRead;
}): (mode: ComposerPromptMode, threadId: string) => ProjectId | null | undefined {
  return (mode, threadId) => {
    const read = sources[mode];
    if (read === undefined) return undefined;
    try {
      const thread = read(threadId);
      if (thread === undefined) return undefined;
      return thread.projectId ?? null;
    } catch {
      return undefined;
    }
  };
}
