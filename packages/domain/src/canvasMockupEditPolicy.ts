import type {
  CanvasMockupBlock,
  CanvasMockupNode,
  CanvasMockupNodeLayout,
  CanvasMockupNodeResponsivePatch,
  CanvasMockupNodeStyle,
} from "@octant/contracts/canvas";

export type MockupBreakpointName = "compact" | "medium" | "expanded";

export function mockupBreakpointForWidth(widthPx: number): MockupBreakpointName {
  if (widthPx < 600) return "compact";
  if (widthPx < 1024) return "medium";
  return "expanded";
}

/**
 * Resolve a mockup node's effective layout, style, and gridColumns for a given
 * preview viewport width without introducing raw CSS strings.
 */
export function resolveMockupNodeAtWidth(
  node: CanvasMockupNode,
  widthPx: number | undefined,
): CanvasMockupNode {
  if (widthPx === undefined || node.breakpoints === undefined) return node;
  const bp = mockupBreakpointForWidth(widthPx);
  const patch: CanvasMockupNodeResponsivePatch | undefined = node.breakpoints[bp];
  if (patch === undefined) return node;
  const mergedLayout: CanvasMockupNodeLayout | undefined =
    patch.layout === undefined ? node.layout : { ...(node.layout ?? {}), ...patch.layout };
  const mergedStyle: CanvasMockupNodeStyle | undefined =
    patch.style === undefined ? node.style : { ...(node.style ?? {}), ...patch.style };
  const gridColumns = patch.gridColumns ?? node.gridColumns;
  return {
    ...node,
    ...(mergedLayout === undefined ? {} : { layout: mergedLayout }),
    ...(mergedStyle === undefined ? {} : { style: mergedStyle }),
    ...(gridColumns === undefined ? {} : { gridColumns }),
  };
}

/**
 * Expand a single level of component instance slot overrides against the
 * mockup's `definitions` catalog. Never recurses into nested instances.
 */
export function resolveMockupInstanceNodes(
  instanceNode: CanvasMockupNode,
  definitions: CanvasMockupBlock["definitions"],
): ReadonlyArray<CanvasMockupNode> {
  if (
    instanceNode.component !== "instance" ||
    instanceNode.defId === undefined ||
    definitions === undefined
  ) {
    return [];
  }
  const def = definitions.find((d) => String(d.defId) === String(instanceNode.defId));
  if (def === undefined) return [];
  const overrides = instanceNode.overrides;
  const result: CanvasMockupNode[] = [];
  for (const templateNode of def.nodes) {
    if (templateNode.component === "instance") continue;
    const slotOverride = overrides?.[String(templateNode.nodeId)];
    if (slotOverride?.hidden === true) continue;
    result.push({
      ...templateNode,
      ...(slotOverride?.label === undefined ? {} : { label: slotOverride.label }),
      ...(slotOverride?.value === undefined ? {} : { value: slotOverride.value }),
      ...(slotOverride?.on === undefined ? {} : { on: slotOverride.on }),
      ...(slotOverride?.tone === undefined ? {} : { tone: slotOverride.tone }),
      ...(slotOverride?.progress === undefined ? {} : { progress: slotOverride.progress }),
      ...(instanceNode.state === undefined ? {} : { state: instanceNode.state }),
    });
  }
  return result;
}

export type CanvasMockupNodePatchFields = Partial<
  Pick<
    CanvasMockupNode,
    | "label"
    | "value"
    | "tone"
    | "on"
    | "icon"
    | "gridColumns"
    | "progress"
    | "layout"
    | "style"
    | "breakpoints"
    | "state"
    | "overrides"
    | "validation"
    | "parentId"
  >
>;

export type CanvasMockupNodeEdit =
  | {
      readonly op: "update-node";
      readonly nodeId: string;
      readonly patch: CanvasMockupNodePatchFields;
    }
  | {
      readonly op: "add-node";
      readonly node: CanvasMockupNode;
      readonly afterNodeId?: string;
    }
  | {
      readonly op: "delete-node";
      readonly nodeId: string;
    }
  | {
      readonly op: "reorder-node";
      readonly nodeId: string;
      readonly afterNodeId?: string;
    };

export interface CanvasMockupMergeConflict {
  readonly nodeId: string;
  readonly field: string;
  readonly manualValue: unknown;
  readonly agentValue: unknown;
}

export type CanvasMockupMergeResult =
  | { readonly kind: "merged"; readonly block: CanvasMockupBlock }
  | { readonly kind: "conflict"; readonly conflicts: ReadonlyArray<CanvasMockupMergeConflict> }
  | { readonly kind: "error"; readonly message: string };

const MERGEABLE_FIELDS = [
  "label",
  "value",
  "tone",
  "on",
  "icon",
  "gridColumns",
  "progress",
  "layout",
  "style",
  "breakpoints",
  "state",
  "overrides",
  "validation",
  "parentId",
] as const satisfies ReadonlyArray<keyof CanvasMockupNodePatchFields>;

function stableEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Three-way field-level merge of agent `mockupEdits` onto the current mockup
 * head relative to the `base` version the agent read. Disjoint manual edits
 * survive untouched; overlapping edits on the same node field fail closed with
 * a structured conflict list.
 */
export function mergeMockupAgentEdits(input: {
  readonly base: CanvasMockupBlock;
  readonly current: CanvasMockupBlock;
  readonly edits: ReadonlyArray<CanvasMockupNodeEdit>;
}): CanvasMockupMergeResult {
  const baseById = new Map(input.base.nodes.map((node) => [String(node.nodeId), node]));
  const nextNodes: CanvasMockupNode[] = input.current.nodes.map((node) => ({ ...node }));
  const conflicts: CanvasMockupMergeConflict[] = [];

  for (const edit of input.edits) {
    if (edit.op === "add-node") {
      if (nextNodes.some((n) => String(n.nodeId) === String(edit.node.nodeId))) {
        return { kind: "error", message: `Node "${String(edit.node.nodeId)}" already exists.` };
      }
      if (edit.afterNodeId === undefined) {
        nextNodes.push(edit.node);
      } else {
        const afterIdx = nextNodes.findIndex((n) => String(n.nodeId) === edit.afterNodeId);
        if (afterIdx < 0) {
          return { kind: "error", message: `Anchor node "${edit.afterNodeId}" does not exist.` };
        }
        nextNodes.splice(afterIdx + 1, 0, edit.node);
      }
      continue;
    }

    if (edit.op === "delete-node") {
      const idx = nextNodes.findIndex((n) => String(n.nodeId) === edit.nodeId);
      if (idx < 0) return { kind: "error", message: `Node "${edit.nodeId}" does not exist.` };
      const currentNode = nextNodes[idx];
      const baseNode = baseById.get(edit.nodeId);
      if (
        currentNode !== undefined &&
        baseNode !== undefined &&
        !stableEqual(currentNode, baseNode)
      ) {
        conflicts.push({
          nodeId: edit.nodeId,
          field: "*",
          manualValue: currentNode,
          agentValue: null,
        });
        continue;
      }
      nextNodes.splice(idx, 1);
      continue;
    }

    if (edit.op === "reorder-node") {
      const fromIdx = nextNodes.findIndex((n) => String(n.nodeId) === edit.nodeId);
      if (fromIdx < 0) return { kind: "error", message: `Node "${edit.nodeId}" does not exist.` };
      const [moved] = nextNodes.splice(fromIdx, 1);
      if (moved === undefined) continue;
      if (edit.afterNodeId === undefined) {
        nextNodes.unshift(moved);
      } else {
        const afterIdx = nextNodes.findIndex((n) => String(n.nodeId) === edit.afterNodeId);
        if (afterIdx < 0) {
          return { kind: "error", message: `Anchor node "${edit.afterNodeId}" does not exist.` };
        }
        nextNodes.splice(afterIdx + 1, 0, moved);
      }
      continue;
    }

    // update-node
    const idx = nextNodes.findIndex((n) => String(n.nodeId) === edit.nodeId);
    const currentNode = nextNodes[idx];
    if (currentNode === undefined) {
      return { kind: "error", message: `Node "${edit.nodeId}" does not exist.` };
    }
    const baseNode = baseById.get(edit.nodeId) ?? currentNode;
    const merged: Record<string, unknown> = { ...currentNode };
    for (const field of MERGEABLE_FIELDS) {
      if (!(field in edit.patch)) continue;
      const agentValue = edit.patch[field];
      const baseValue = baseNode[field];
      const manualValue = currentNode[field];
      if (stableEqual(agentValue, baseValue)) continue;
      if (!stableEqual(manualValue, baseValue) && !stableEqual(manualValue, agentValue)) {
        conflicts.push({
          nodeId: edit.nodeId,
          field,
          manualValue,
          agentValue,
        });
        continue;
      }
      if (agentValue === undefined) {
        delete merged[field];
      } else {
        merged[field] = agentValue;
      }
    }
    nextNodes[idx] = merged as CanvasMockupNode;
  }

  if (conflicts.length > 0) {
    return { kind: "conflict", conflicts };
  }
  return {
    kind: "merged",
    block: {
      ...input.current,
      nodes: nextNodes,
    },
  };
}

/**
 * Align selected nodes by updating their layout alignment token (and shared
 * parent's cross-axis alignment when siblings share a container).
 */
export function alignMockupNodes(
  block: CanvasMockupBlock,
  nodeIds: ReadonlyArray<string>,
  align: "start" | "center" | "end" | "stretch",
): CanvasMockupBlock {
  const targetSet = new Set(nodeIds);
  if (targetSet.size === 0) return block;
  const parentIds = new Set<string>();
  for (const node of block.nodes) {
    if (targetSet.has(String(node.nodeId)) && node.parentId !== undefined) {
      parentIds.add(String(node.parentId));
    }
  }
  const sharedParent = parentIds.size === 1 ? Array.from(parentIds)[0] : undefined;
  return {
    ...block,
    nodes: block.nodes.map((node) => {
      if (sharedParent !== undefined && String(node.nodeId) === sharedParent) {
        return { ...node, layout: { ...(node.layout ?? {}), align } };
      }
      if (targetSet.has(String(node.nodeId))) {
        return { ...node, layout: { ...(node.layout ?? {}), align } };
      }
      return node;
    }),
  };
}

/**
 * Distribute selected sibling nodes evenly along `direction` with a semantic
 * spacing token (`gap`) on their shared container.
 */
export function distributeMockupNodes(
  block: CanvasMockupBlock,
  nodeIds: ReadonlyArray<string>,
  direction: "row" | "column",
  gap: CanvasMockupNodeLayout["gap"] = "$space-md",
): CanvasMockupBlock {
  const targetSet = new Set(nodeIds);
  if (targetSet.size < 2) return block;
  const parentIds = new Set<string>();
  for (const node of block.nodes) {
    if (targetSet.has(String(node.nodeId)) && node.parentId !== undefined) {
      parentIds.add(String(node.parentId));
    }
  }
  const sharedParent = parentIds.size === 1 ? Array.from(parentIds)[0] : undefined;
  if (sharedParent === undefined) return block;
  return {
    ...block,
    nodes: block.nodes.map((node) =>
      String(node.nodeId) === sharedParent
        ? {
            ...node,
            layout: {
              ...(node.layout ?? {}),
              direction,
              justify: "between",
              gap,
            },
          }
        : node,
    ),
  };
}

/**
 * Selection-scoped bulk token swap across fill, textColor, borderColor,
 * radius, and gap fields in one atomic undoable edit.
 */
export function replaceMockupTokenInSelection(
  block: CanvasMockupBlock,
  nodeIds: ReadonlyArray<string>,
  fromToken: string,
  toToken: string,
): { readonly block: CanvasMockupBlock; readonly replacedCount: number } {
  const targetSet = new Set(nodeIds);
  if (targetSet.size === 0 || fromToken === toToken) return { block, replacedCount: 0 };
  let replacedCount = 0;
  const nodes = block.nodes.map((node) => {
    if (!targetSet.has(String(node.nodeId))) return node;
    let changed = false;
    let nextStyle = node.style;
    if (nextStyle !== undefined) {
      const styleCopy: Record<string, unknown> = { ...nextStyle };
      for (const key of ["fill", "textColor", "borderColor", "radius"] as const) {
        if (nextStyle[key] === fromToken) {
          styleCopy[key] = toToken;
          replacedCount += 1;
          changed = true;
        }
      }
      if (changed) nextStyle = styleCopy as CanvasMockupNodeStyle;
    }
    let nextLayout = node.layout;
    if (nextLayout !== undefined && nextLayout.gap === fromToken) {
      nextLayout = { ...nextLayout, gap: toToken as CanvasMockupNodeLayout["gap"] };
      replacedCount += 1;
      changed = true;
    }
    if (!changed) return node;
    return {
      ...node,
      ...(nextStyle === undefined ? {} : { style: nextStyle }),
      ...(nextLayout === undefined ? {} : { layout: nextLayout }),
    };
  });
  return { block: { ...block, nodes }, replacedCount };
}

export interface MockupGapMeasurement {
  readonly containerId: string;
  readonly direction: "row" | "column";
  readonly gapToken: string;
  readonly paddingToken: string;
  readonly siblingCount: number;
}

/** Read layout gap & padding tokens around the selected mockup nodes for gap rulers. */
export function measureMockupSelectionGaps(
  block: CanvasMockupBlock,
  nodeIds: ReadonlyArray<string>,
): MockupGapMeasurement | undefined {
  const firstId = nodeIds[0];
  if (firstId === undefined) return undefined;
  const selected = block.nodes.find((n) => String(n.nodeId) === firstId);
  if (selected === undefined) return undefined;
  const container =
    selected.parentId === undefined
      ? selected
      : (block.nodes.find((n) => String(n.nodeId) === String(selected.parentId)) ?? selected);
  const siblingCount = block.nodes.filter(
    (n) => n.parentId !== undefined && String(n.parentId) === String(container.nodeId),
  ).length;
  const padding = container.layout?.padding;
  const paddingToken =
    padding === undefined
      ? "md"
      : typeof padding === "string" || typeof padding === "number"
        ? String(padding)
        : `${String(padding.top)}/${String(padding.right)}/${String(padding.bottom)}/${String(padding.left)}`;
  return {
    containerId: String(container.nodeId),
    direction: container.layout?.direction ?? (container.component === "row" ? "row" : "column"),
    gapToken: container.layout?.gap === undefined ? "sm" : String(container.layout.gap),
    paddingToken,
    siblingCount,
  };
}
