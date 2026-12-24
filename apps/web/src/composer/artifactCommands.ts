import { createContext, useCallback, useContext, useMemo } from "react";
import type { ChatThreadId, CodeThreadId, ProjectId, WorkThreadId } from "@octant/contracts";
import type { CanvasId } from "@octant/contracts/canvas";
import type { ComposerArtifactCommandName } from "@octant/contracts/canvas-thread-artifact";
import type { OctantMode } from "@octant/contracts/modes";
import {
  composerTextWasTyped,
  noteTypedComposerText,
} from "@octant/client-runtime/typed-composer-text";
import {
  COMPOSER_ARTIFACT_COMMAND_NAMES,
  composerArtifactCommandDetail,
  composerArtifactLookupFailure,
  composerArtifactRequest,
  readComposerArtifactCommand,
} from "@octant/domain/composer-artifact-command";
import type { OctantCommand } from "../palette/commandModel";

/** The thread a composer sends to, as a command reads its artifacts. */
export interface ComposerArtifactThread {
  readonly mode: OctantMode;
  readonly threadId: ChatThreadId | WorkThreadId | CodeThreadId;
  readonly projectId: ProjectId | null;
}

export interface ComposerArtifactCanvas {
  readonly canvasId: CanvasId;
  readonly title: string;
}

/**
 * What the shell lends every composer for `/doc`, `/sheet`, `/deck` and
 * `/design`: the host's read of a thread's newest artifact of a kind, under
 * the thread's own authority, and a way to open it beside the conversation.
 * Where no shell provides it, the commands are not offered and a draft is
 * sent as written.
 */
export interface ComposerArtifactHost {
  readonly newest: (
    thread: ComposerArtifactThread,
    command: ComposerArtifactCommandName,
  ) => Promise<ComposerArtifactCanvas | undefined>;
  readonly open: (thread: ComposerArtifactThread, canvas: ComposerArtifactCanvas) => void;
}

export const ComposerArtifactHostContext = createContext<ComposerArtifactHost | undefined>(
  undefined,
);

/**
 * What a send does with a draft: open an artifact instead, send this text, or
 * nothing, because the thread's artifacts could not be read. A bare command
 * is never sent on a guess, so no provider receives it.
 */
export type ComposerArtifactStep =
  | { readonly kind: "opened" }
  | { readonly kind: "send"; readonly text: string }
  | { readonly kind: "refused"; readonly message: string };

/**
 * How a composer takes its draft out while a bare command looks for its
 * artifact, as a send does at once, and puts it back when the look fails.
 * The composer keeps anything written since rather than put the draft back.
 */
export interface ComposerArtifactDraftHold {
  readonly clear: () => void;
  readonly restore: () => void;
}

/** The four commands as `/` rows, each writing `/name ` into the draft. */
export function useComposerArtifactCommands(): ReadonlyArray<OctantCommand> {
  const host = useContext(ComposerArtifactHostContext);
  return useMemo(
    () =>
      host === undefined
        ? []
        : COMPOSER_ARTIFACT_COMMAND_NAMES.map((name) => ({
            id: `artifact-command:${name}`,
            title: `/${name}`,
            rankedTitle: name,
            group: "Artifacts" as const,
            detail: composerArtifactCommandDetail(name),
            keywords: [name],
            action: { kind: "address" as const, reference: `/${name} ` },
          })),
    [host],
  );
}

/**
 * The plain request a leading command becomes, in place of the draft. The
 * person's claim to have typed the draft carries over to the request, since
 * the request is their own command and words with Octant's fixed wording
 * around them; a draft they did not type claims nothing.
 */
function requestInScope(draft: string, scope: string): string {
  const command = readComposerArtifactCommand(draft);
  if (command === undefined) return draft;
  const request = composerArtifactRequest(command);
  if (composerTextWasTyped(scope, draft)) noteTypedComposerText(scope, request);
  return request;
}

/**
 * The step a first-turn draft takes before it sends: a leading command has no
 * thread to open an artifact from yet, so it becomes a plain request.
 */
export function useArtifactCommandRequest(scope: string): (draft: string) => string {
  const host = useContext(ComposerArtifactHostContext);
  return useCallback(
    (draft: string) => (host === undefined ? draft : requestInScope(draft, scope)),
    [host, scope],
  );
}

/**
 * The step an open thread's composer takes before it sends. A leading
 * command with nothing after it opens the thread's newest artifact of its
 * kind beside the conversation and sends nothing; with words after it, or
 * with no such artifact, it becomes a plain request. When the thread's
 * artifacts cannot be read, nothing is sent and the draft comes back. Any
 * other draft is sent as written.
 */
export function useArtifactCommandStep(
  thread: ComposerArtifactThread | undefined,
  scope: string,
): (draft: string, hold?: ComposerArtifactDraftHold) => Promise<ComposerArtifactStep> {
  const host = useContext(ComposerArtifactHostContext);
  const mode = thread?.mode;
  const threadId = thread?.threadId;
  const projectId = thread?.projectId;
  return useCallback(
    async (draft: string, hold?: ComposerArtifactDraftHold): Promise<ComposerArtifactStep> => {
      if (host === undefined) return { kind: "send", text: draft };
      const command = readComposerArtifactCommand(draft);
      if (command === undefined) return { kind: "send", text: draft };
      if (
        command.words === "" &&
        mode !== undefined &&
        threadId !== undefined &&
        projectId !== undefined
      ) {
        const at = { mode, threadId, projectId };
        // The composer empties at once, as a send does, while the host looks.
        hold?.clear();
        let newest: ComposerArtifactCanvas | undefined;
        try {
          newest = await host.newest(at, command.name);
        } catch {
          hold?.restore();
          return { kind: "refused", message: composerArtifactLookupFailure(command.name) };
        }
        if (newest !== undefined) {
          host.open(at, newest);
          return { kind: "opened" };
        }
      }
      return { kind: "send", text: requestInScope(draft, scope) };
    },
    [host, mode, projectId, scope, threadId],
  );
}
