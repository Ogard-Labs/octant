import type { CanvasClient } from "@octant/client-runtime/canvas-client";
import { decodeCanvasId, type CanvasId } from "@octant/contracts/canvas-identity";
import type { ProjectId } from "@octant/contracts";
import type { OctantMode } from "@octant/contracts/modes";
import {
  canvasInlineReference,
  canvasInlineReferenceHref,
} from "@octant/domain/canvas-document-policy";
import { useContext, useMemo, useRef } from "react";
import { ThreadReferencesContext } from "../../threadReferences/ThreadReferences";
import { threadModeLabel } from "../../threadReferences/threadModeLabel";
import type { RichTextReferenceOption } from "../editor/RichTextEditor";
import type { CanvasInlineReferences, CanvasInlineReferenceTarget } from "./canvasInlineReferences";

/** How the shell opens a Canvas in a tab. */
export interface CanvasOpenRequest {
  readonly mode: OctantMode;
  readonly title: string;
  readonly canvasId: CanvasId;
  /** The Canvas's Project, or null for a Chat Canvas owned by its thread. */
  readonly projectId: ProjectId | null;
}

const CLOSED: CanvasInlineReferenceTarget = { kind: "closed" };
const SCOPE_MODE = {
  "chat-virtual": "chat",
  "work-root": "work",
  "code-worktree": "code",
} as const satisfies Record<string, OctantMode>;
const MATCHES_PER_KIND = 6;

/**
 * The host's answer for each Canvas a document names: read once per Canvas
 * while the document is open, and only through the same read that opens a
 * Canvas, so a reference is drawn exactly where this window may open it.
 */
export function useCanvasInlineReferences(
  client: CanvasClient | undefined,
  onOpenCanvas: ((request: CanvasOpenRequest) => void) | undefined,
): CanvasInlineReferences | undefined {
  // The shell hands a new open handler on every render; the answers outlive it.
  const open = useRef(onOpenCanvas);
  open.current = onOpenCanvas;
  return useMemo(() => {
    if (client === undefined) return undefined;
    const answers = new Map<string, Promise<CanvasInlineReferenceTarget>>();
    const openCanvas = (request: CanvasOpenRequest) => open.current?.(request);
    return {
      check: (canvasId: string) => {
        let answer = answers.get(canvasId);
        if (answer === undefined) {
          answer = askHost(client, canvasId, open.current === undefined ? undefined : openCanvas);
          answers.set(canvasId, answer);
        }
        return answer;
      },
    };
  }, [client]);
}

async function askHost(
  client: CanvasClient,
  canvasId: string,
  onOpenCanvas: ((request: CanvasOpenRequest) => void) | undefined,
): Promise<CanvasInlineReferenceTarget> {
  let id: CanvasId;
  try {
    id = decodeCanvasId(canvasId);
  } catch {
    return CLOSED;
  }
  const outcome = await client.get(id);
  if (outcome.kind !== "ready") return CLOSED;
  const title = outcome.version.definition.title;
  const scope = outcome.workspace;
  if (onOpenCanvas === undefined || scope === undefined) return { kind: "open", title };
  const request: CanvasOpenRequest = {
    mode: SCOPE_MODE[scope.kind],
    title,
    canvasId: id,
    projectId: scope.projectId,
  };
  return { kind: "open", title, open: () => onOpenCanvas(request) };
}

/**
 * What `@` in the editor offers: the Canvases of this Canvas's Project, as the
 * host lists them, and the threads this window lists. Nothing else is asked
 * of the host, and a name the reader may not open is drawn as text anyway.
 */
export function useInlineReferenceSearch(
  client: CanvasClient | undefined,
  projectId: ProjectId | null,
  ownCanvasId: string,
): ((query: string) => Promise<ReadonlyArray<RichTextReferenceOption>>) | undefined {
  const threads = useContext(ThreadReferencesContext);
  return useMemo(() => {
    if (client === undefined && threads === undefined) return undefined;
    return async (query: string) => {
      const needle = query.trim().toLowerCase();
      const listed =
        client === undefined || projectId === null
          ? []
          : await client
              .inventory(projectId, needle === "" ? undefined : needle)
              .then((list) => list.entries)
              .catch(() => []);
      const canvases = listed
        .filter((entry) => String(entry.canvasId) !== ownCanvasId)
        .slice(0, MATCHES_PER_KIND)
        .map((entry) => ({
          href: canvasInlineReferenceHref({ kind: "canvas", id: String(entry.canvasId) }),
          title: entry.title,
          meta: "Canvas",
        }));
      const rows =
        threads === undefined
          ? []
          : [
              ...threads.chat.map((thread) => ({ thread, mode: "chat" as const })),
              ...threads.work.map((thread) => ({ thread, mode: "work" as const })),
              ...threads.code.map((thread) => ({ thread, mode: "code" as const })),
            ];
      const named = rows
        .filter(
          ({ thread }) =>
            (needle === "" || thread.title.toLowerCase().includes(needle)) &&
            canvasInlineReference(
              canvasInlineReferenceHref({ kind: "thread", id: thread.threadId }),
            ) !== undefined,
        )
        .slice(0, MATCHES_PER_KIND)
        .map(({ thread, mode }) => ({
          href: canvasInlineReferenceHref({ kind: "thread", id: thread.threadId }),
          title: thread.title,
          meta: `${threadModeLabel(mode)} thread`,
        }));
      return [...canvases, ...named];
    };
  }, [client, ownCanvasId, projectId, threads]);
}
