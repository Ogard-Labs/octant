import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ThreadId } from "@octant/contracts/thread-id";
import {
  decodeCodeTerminalId,
  type ThreadWithCheckout,
  type CodeTerminalId,
} from "@octant/contracts/checkout-threads";
import type { ProjectId, ProjectSummary } from "@octant/contracts/projects";
import type { WindowWorkspace } from "@octant/contracts";
import type { ZenSourceContext } from "@octant/contracts/zen";

export interface ZenTerminalPinTarget {
  readonly checkoutId: ThreadWithCheckout["checkoutId"];
  readonly terminalId: CodeTerminalId;
  readonly threadId: ThreadId;
  readonly title: string;
}

/**
 * Resolve the default terminal a checkout thread owns. Zen can pin that existing
 * process, but it must not start or restart one from the focus-zone surface.
 */
export function resolveZenTerminalPinTarget(
  sourceContext: ZenSourceContext,
  threads: ReadonlyArray<ThreadWithCheckout>,
): ZenTerminalPinTarget | undefined {
  if (sourceContext.threadKind !== THREAD_ROUTE.checkout) return undefined;
  const thread = threads.find(
    (candidate) => String(candidate.id) === String(sourceContext.threadId),
  );
  if (thread === undefined || thread.executionPolicy === "plan") return undefined;
  return {
    checkoutId: thread.checkoutId,
    // Code's original terminal uses the thread identity as its terminal
    // identity. The server still verifies that the process exists and belongs
    // to this thread before it writes the Zen card.
    terminalId: decodeCodeTerminalId(String(thread.id)),
    threadId: thread.id,
    title: thread.title,
  };
}

/**
 * The Project whose terminal Zen's "This Project" opens: the window's Project
 * in the mode it is showing first, then its Project in the other mode. A local
 * folder Project's terminal is offered whatever its Developer tools switch says:
 * a terminal is the person's own surface, not authority the switch grants.
 */
export function resolveZenProjectTerminalTarget(
  workspace: Pick<WindowWorkspace, "activeMode" | "contextByMode">,
  projects: ReadonlyArray<ProjectSummary>,
): { readonly projectId: ProjectId; readonly name: string } | undefined {
  const modes: ReadonlyArray<FolderBoundRoute> =
    workspace.activeMode === THREAD_ROUTE.folder
      ? [THREAD_ROUTE.folder, THREAD_ROUTE.checkout]
      : [THREAD_ROUTE.checkout, THREAD_ROUTE.folder];
  for (const mode of modes) {
    const projectId = workspace.contextByMode[mode].projectId ?? undefined;
    if (projectId === undefined) continue;
    const project = projects.find(
      (candidate) =>
        String(candidate.id) === String(projectId) &&
        candidate.lifecycle === "active" &&
        candidate.type === mode,
    );
    if (project !== undefined) return { projectId: project.id, name: project.name };
  }
  return undefined;
}

/** The threads a desk already holds as thread cards, by thread id. */
export function zenPinnedThreadIds(
  space: {
    readonly elements: ReadonlyArray<{
      readonly kind: string;
      readonly sourceContext?: { readonly threadId: string } | null;
    }>;
  } | null,
): ReadonlySet<string> {
  return new Set(
    (space?.elements ?? []).flatMap((element) =>
      element.kind === "thread" && element.sourceContext != null
        ? [String(element.sourceContext.threadId)]
        : [],
    ),
  );
}
