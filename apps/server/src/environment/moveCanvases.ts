import { movedThreadRoute } from "@octant/domain/thread-move-prompt";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import { randomUUID } from "node:crypto";
import {
  LOCAL_HOST_ID,
  decodeCanvasId,
  decodeCanvasVersion,
  decodeCanvasVersionId,
  type CanvasVersion,
  type CanvasVersionId,
} from "@octant/contracts";
import type { MovedConversation, PersonalMove } from "@octant/contracts/thread-move-requests";
import { assertCanvasCreate, assertCanvasVersionAppend } from "@octant/domain";
import type { CanvasService } from "../canvas/canvasService";
import { portableText } from "./movePreflight";

// These blocks are self-contained data. A source, action or embedded runtime
// needs an independent authority decision and must not bind by a matching id.
const standalone = new Set([
  "heading",
  "rich-text",
  "callout",
  "divider",
  "metric",
  "progress",
  "status",
  "key-value",
  "table",
  "chart",
  "timeline",
  "diagram",
  "sequence",
  "state",
  "er",
  "swimlane",
  "mindmap",
  "code-excerpt",
  "pseudocode",
  "diff",
  "summary",
  "plan",
  "treemap",
  "heatmap",
  "bar-list",
  "comparison-matrix",
  "math",
  "whiteboard",
]);

function portable(value: unknown): boolean {
  if (typeof value === "string") return portableText(value);
  return !value || typeof value !== "object" || Object.values(value).every(portable);
}

type Histories = NonNullable<MovedConversation["canvases"]>;
export function reviewCanvases(histories: Histories, threadId: string, mode: ThreadRoute) {
  const seen = new Set<string>();
  for (const history of histories) {
    const first = history[0];
    if (!first || seen.has(first.canvasId)) return false;
    seen.add(first.canvasId);
    const ids = new Set<CanvasVersionId>();
    let prior: CanvasVersion | undefined;
    for (const version of history) {
      const { definition, checkpoint } = version;
      const { provenance } = definition;
      if (
        provenance.mode !== mode ||
        provenance.threadId !== threadId ||
        provenance.projectId !== first.definition.provenance.projectId ||
        (mode === THREAD_ROUTE.text && provenance.projectId !== null) ||
        ids.has(version.versionId) ||
        (checkpoint?.restoredFromVersionId && !ids.has(checkpoint.restoredFromVersionId)) ||
        definition.sourceManifest.length ||
        definition.designSystem ||
        definition.directions?.length ||
        definition.blocks.some((block) => !standalone.has(block.kind)) ||
        !portable(version)
      )
        return false;
      ids.add(version.versionId);
      prior = prior
        ? assertCanvasVersionAppend(first.canvasId, prior, version)
        : assertCanvasCreate(first.canvasId, version);
    }
  }
  return true;
}

export function bindMoveCanvases(histories: Histories, move: PersonalMove, threadId: string) {
  const mode = movedThreadRoute(move);
  if (!reviewCanvases(histories, move.threadId, mode)) throw Error("Unsupported artifact history.");
  const provenance = {
    hostId: LOCAL_HOST_ID,
    projectId:
      move[THREAD_ROUTE.checkout]?.project.projectId ??
      move[THREAD_ROUTE.folder]?.project.projectId ??
      null,
    threadId,
  };
  return histories.map((history): Parameters<CanvasService["carryMovedCanvas"]>[0] => {
    const canvasId = decodeCanvasId(randomUUID());
    const ids = new Map<CanvasVersionId, CanvasVersionId>();
    let previous: CanvasVersion | undefined;
    const versions = history.map((original) => {
      const versionId = decodeCanvasVersionId(randomUUID());
      ids.set(original.versionId, versionId);
      const { checkpoint, ...version } = original;
      const source = decodeCanvasVersion({
        ...version,
        canvasId,
        versionId,
        definition: {
          ...version.definition,
          provenance: { ...version.definition.provenance, ...provenance },
        },
        ...(checkpoint
          ? {
              checkpoint: {
                kind: checkpoint.kind,
                touchedBlockIds: checkpoint.touchedBlockIds,
                touchedFrameIds: checkpoint.touchedFrameIds,
                restoredFromSequence: checkpoint.restoredFromSequence,
                ...(checkpoint.restoredFromVersionId
                  ? { restoredFromVersionId: ids.get(checkpoint.restoredFromVersionId) }
                  : {}),
              },
            }
          : {}),
      });
      previous = previous
        ? assertCanvasVersionAppend(canvasId, previous, source)
        : assertCanvasCreate(canvasId, source);
      return { source, versionId };
    });
    return { canvasId, versions, provenance, carriesOutsideContent: true };
  });
}
