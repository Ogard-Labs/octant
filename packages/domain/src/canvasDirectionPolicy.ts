import {
  CANVAS_MAX_BLOCKS,
  CANVAS_MAX_DIRECTIONS,
  decodeCanvasBlockId,
  type CanvasBlock,
  type CanvasDefinition,
  type CanvasDirection,
  type CanvasMockupBlock,
  type CanvasMockupNode,
  type CanvasVersionId,
} from "@octant/contracts/canvas";
import type { UtcTimestamp } from "@octant/contracts/events";

export type DirectionAdoptScope = "copy" | "style" | "layout" | "all";

/**
 * Branch one or more blocks into a persistent named `CanvasDirection` inside
 * the same Artifact. Duplicated blocks get fresh `blockId`s while preserving
 * internal mockup `nodeId`s for structural comparison and selective adoption.
 * Enforces single-direction ownership per block.
 */
export function branchCanvasDirection(input: {
  readonly definition: CanvasDefinition;
  readonly sourceBlockIds: ReadonlyArray<string>;
  readonly directionId: string;
  readonly name: string;
  readonly originVersionId: CanvasVersionId;
  readonly originSequence: number;
  readonly createdAt: UtcTimestamp;
  readonly rationale?: string;
}):
  | {
      readonly ok: true;
      readonly definition: CanvasDefinition;
      readonly direction: CanvasDirection;
    }
  | { readonly ok: false; readonly message: string } {
  const existing = input.definition.directions ?? [];
  if (existing.length >= CANVAS_MAX_DIRECTIONS) {
    return {
      ok: false,
      message: `At most ${String(CANVAS_MAX_DIRECTIONS)} directions are allowed per artifact.`,
    };
  }
  if (existing.some((d) => String(d.directionId) === input.directionId)) {
    return { ok: false, message: `Direction "${input.directionId}" already exists.` };
  }
  const sourceBlocks = input.sourceBlockIds
    .map((id) => input.definition.blocks.find((b) => String(b.blockId) === id))
    .filter((b): b is CanvasBlock => b !== undefined);
  if (sourceBlocks.length === 0) {
    return { ok: false, message: "Select at least one block to branch into a direction." };
  }
  if (input.definition.blocks.length + sourceBlocks.length > CANVAS_MAX_BLOCKS) {
    return {
      ok: false,
      message: `Branching would exceed the ${String(CANVAS_MAX_BLOCKS)}-block limit.`,
    };
  }

  const usedBlockIds = new Set(input.definition.blocks.map((b) => String(b.blockId)));
  const slug = input.directionId.replace(/[^a-zA-Z0-9_-]/g, "-").slice(0, 24);
  const clonedBlocks: CanvasBlock[] = [];
  const clonedIds: Array<CanvasBlock["blockId"]> = [];

  for (const [idx, block] of sourceBlocks.entries()) {
    let candidate = `${String(block.blockId)}-${slug}`;
    if (usedBlockIds.has(candidate)) {
      candidate = `${String(block.blockId)}-${slug}-${String(idx + 1)}`;
    }
    usedBlockIds.add(candidate);
    const nextBlockId = decodeCanvasBlockId(candidate);
    clonedIds.push(nextBlockId);
    // Preserve internal mockup nodeIds / design frameIds so structural diff &
    // selective adoption match corresponding elements across directions.
    clonedBlocks.push({
      ...block,
      blockId: nextBlockId,
      ...("title" in block && typeof block.title === "string"
        ? { title: `${block.title} (${input.name})`.slice(0, 120) }
        : {}),
    } as CanvasBlock);
  }

  const originBlock = sourceBlocks[0];
  if (originBlock === undefined) {
    return { ok: false, message: "No source block to branch." };
  }

  const direction: CanvasDirection = {
    directionId: input.directionId as CanvasDirection["directionId"],
    name: input.name.trim().slice(0, 120) || input.directionId,
    status: "active",
    origin: {
      versionId: input.originVersionId,
      sequence: input.originSequence,
      blockId: originBlock.blockId,
    },
    blockIds: clonedIds,
    ...(input.rationale === undefined || input.rationale.trim() === ""
      ? {}
      : { rationale: input.rationale.trim().slice(0, 2_000) }),
    createdAt: input.createdAt,
  };

  return {
    ok: true,
    direction,
    definition: {
      ...input.definition,
      blocks: [...input.definition.blocks, ...clonedBlocks],
      directions: [...existing, direction],
    },
  };
}

/** Update a direction's status (`active` | `chosen` | `discarded`). */
export function setCanvasDirectionStatus(
  definition: CanvasDefinition,
  directionId: string,
  status: CanvasDirection["status"],
  decidedAt?: UtcTimestamp,
): CanvasDefinition {
  const existing = definition.directions ?? [];
  const updated = existing.map((direction) => {
    if (String(direction.directionId) !== directionId) return direction;
    return {
      ...direction,
      status,
      ...(status !== "active" && decidedAt !== undefined ? { decidedAt } : {}),
    };
  });
  return {
    ...definition,
    directions: updated,
  };
}

function mergeMockupNodeForScope(
  target: CanvasMockupNode,
  source: CanvasMockupNode,
  scope: DirectionAdoptScope,
): CanvasMockupNode {
  if (scope === "all") return { ...source };
  if (scope === "copy") {
    return {
      ...target,
      label: source.label,
      ...(source.value === undefined ? {} : { value: source.value }),
    };
  }
  if (scope === "style") {
    return {
      ...target,
      ...(source.tone === undefined ? {} : { tone: source.tone }),
      ...(source.style === undefined ? {} : { style: source.style }),
    };
  }
  // layout
  return {
    ...target,
    ...(source.layout === undefined ? {} : { layout: source.layout }),
    ...(source.breakpoints === undefined ? {} : { breakpoints: source.breakpoints }),
    ...(source.gridColumns === undefined ? {} : { gridColumns: source.gridColumns }),
  };
}

/**
 * Selectively adopt changes from one named direction (or source block set)
 * into a target direction without overwriting unrelated fields.
 */
export function adoptCanvasDirectionChanges(input: {
  readonly definition: CanvasDefinition;
  readonly fromDirectionId: string;
  readonly toDirectionId: string;
  readonly scope: DirectionAdoptScope;
  readonly nodeIds?: ReadonlyArray<string>;
}):
  | { readonly ok: true; readonly definition: CanvasDefinition; readonly adoptedCount: number }
  | { readonly ok: false; readonly message: string } {
  const directions = input.definition.directions ?? [];
  const fromDir = directions.find((d) => String(d.directionId) === input.fromDirectionId);
  const toDir = directions.find((d) => String(d.directionId) === input.toDirectionId);
  if (fromDir === undefined || toDir === undefined) {
    return { ok: false, message: "Both source and target directions must exist." };
  }
  const nodeFilter = input.nodeIds === undefined ? undefined : new Set(input.nodeIds);
  const blockById = new Map(input.definition.blocks.map((b) => [String(b.blockId), b]));
  const replacements = new Map<string, CanvasBlock>();
  let adoptedCount = 0;

  const pairCount = Math.min(fromDir.blockIds.length, toDir.blockIds.length);
  for (let i = 0; i < pairCount; i += 1) {
    const fromBlock = blockById.get(String(fromDir.blockIds[i]));
    const toBlock = blockById.get(String(toDir.blockIds[i]));
    if (fromBlock === undefined || toBlock === undefined || fromBlock.kind !== toBlock.kind) {
      continue;
    }
    if (fromBlock.kind === "mockup" && toBlock.kind === "mockup") {
      const fromByNode = new Map(fromBlock.nodes.map((n) => [String(n.nodeId), n]));
      const nextNodes = toBlock.nodes.map((targetNode) => {
        const id = String(targetNode.nodeId);
        if (nodeFilter !== undefined && !nodeFilter.has(id)) return targetNode;
        const sourceNode = fromByNode.get(id);
        if (sourceNode === undefined) return targetNode;
        adoptedCount += 1;
        return mergeMockupNodeForScope(targetNode, sourceNode, input.scope);
      });
      replacements.set(String(toBlock.blockId), {
        ...toBlock,
        nodes: nextNodes,
      } as CanvasMockupBlock);
    } else if (
      (input.scope === "copy" || input.scope === "all") &&
      fromBlock.kind === "rich-text" &&
      toBlock.kind === "rich-text"
    ) {
      adoptedCount += 1;
      replacements.set(String(toBlock.blockId), { ...toBlock, text: fromBlock.text });
    }
  }

  if (adoptedCount === 0) {
    return { ok: false, message: "No matching elements found to adopt between those directions." };
  }

  return {
    ok: true,
    adoptedCount,
    definition: {
      ...input.definition,
      blocks: input.definition.blocks.map(
        (block) => replacements.get(String(block.blockId)) ?? block,
      ),
    },
  };
}
