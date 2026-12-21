import type { CanvasVersion, ProjectId, WindowId } from "@octant/contracts";
import type {
  DesktopContinuation,
  DesktopContinuationTarget,
} from "@octant/contracts/continue-on-desktop";

/**
 * Whether a design a window sends to a phone is one the thread made: the
 * Canvas came from this exact thread, and its current version holds a design
 * with that block. The phone still reads the Canvas under its own pairing, so
 * this check only keeps an offer from naming a place that is not there.
 */
export function continuationDesignOnThread(
  target: DesktopContinuationTarget,
  current: Pick<CanvasVersion, "definition"> | undefined,
): boolean {
  const design = target.canvas;
  if (design === undefined) return true;
  if (current === undefined) return false;
  const { provenance, blocks } = current.definition;
  return (
    provenance.mode === target.mode &&
    String(provenance.threadId) === target.threadId &&
    blocks.some((block) => block.kind === "design" && String(block.blockId) === design.blockId)
  );
}

type ContinuationThread = Pick<DesktopContinuation, "title" | "projectId">;
type CanvasMode = CanvasVersion["definition"]["provenance"]["mode"];

/**
 * The host's check of a place offered between a window and a phone, at offer
 * and again at Open. A design must be on a Canvas this thread made
 * (`continuationDesignOnThread`), and the thread's own read must admit the
 * place. Then it takes what the phone's own Canvas read takes: the thread is
 * still filed in the Canvas's Project, and that Project is active and of the
 * Canvas's mode for the caller. A Canvas from a Chat thread filed nowhere
 * stays that thread's wherever it is filed now.
 */
export function continuationResolver(input: {
  readonly currentVersion: (canvasId: string) => Pick<CanvasVersion, "definition"> | undefined;
  readonly thread: (
    scope: WindowId,
    target: DesktopContinuationTarget,
  ) => Promise<ContinuationThread | undefined>;
  /** Whether the Project is active and of the mode for the caller, as the phone's read asks. */
  readonly projectOfMode: (
    scope: WindowId,
    projectId: ProjectId,
    mode: CanvasMode,
  ) => Promise<boolean>;
}): (
  scope: WindowId,
  target: DesktopContinuationTarget,
) => Promise<ContinuationThread | undefined> {
  return async (scope, target) => {
    const design = target.canvas;
    const current = design === undefined ? undefined : input.currentVersion(design.canvasId);
    if (!continuationDesignOnThread(target, current)) return undefined;
    const thread = await input.thread(scope, target);
    if (thread === undefined || current === undefined) return thread;
    const { projectId: canvasProjectId, mode } = current.definition.provenance;
    if (canvasProjectId === null) return thread;
    if (String(thread.projectId) !== String(canvasProjectId)) return undefined;
    return (await input.projectOfMode(scope, canvasProjectId, mode)) ? thread : undefined;
  };
}
