import {
  CANVAS_MAX_PLAN_PHASES,
  CANVAS_MAX_PLAN_TASKS,
  CANVAS_SCHEMA_VERSION,
  decodeCanvasDocumentReviseCommand,
  decodeCanvasPlanPhaseId,
  decodeCanvasPlanTaskId,
  decodeCanvasVersionId,
  decodeUtcTimestamp,
  type CanvasBlock,
  type CanvasDocumentReviseCommand,
  type CanvasPlanBlock,
  type CanvasPlanPhase,
  type CanvasPlanPhaseId,
  type CanvasPlanTask,
  type CanvasPlanTaskId,
  type CanvasPlanTaskStatus,
  type CanvasVersion,
} from "@octant/contracts";
import { t } from "../language/translate";

const LOCAL_CANVAS_ACTOR_ID = "00000000-0000-4000-8000-000000000002";

export const BOARD_TASK_STATUSES: ReadonlyArray<{
  readonly id: CanvasPlanTaskStatus;
  readonly label: string;
}> = [
  { id: "todo", label: t("To do") },
  { id: "doing", label: t("Doing") },
  { id: "blocked", label: t("Blocked") },
  { id: "done", label: t("Done") },
];

export type BoardEditResult =
  | { readonly ok: true; readonly block: CanvasPlanBlock }
  | { readonly ok: false; readonly message: string };

/**
 * Only a non-read-only session paired directly by the host's own person on a
 * fresh connection may show or send Canvas mutations. The host still checks
 * every mutation itself and refuses restricted or hub-introduced devices.
 */
export function canMutateCanvasOnPhone(input: {
  readonly actsAsHostPerson: boolean;
  readonly watchingOnly: boolean;
  readonly stale: boolean;
}): boolean {
  return input.actsAsHostPerson && !input.watchingOnly && !input.stale;
}

/** Whether a Canvas version holds a running design block that can use the network switch. */
export function canvasHasRunningDesign(version: CanvasVersion): boolean {
  return version.definition.blocks.some(
    (block) => block.kind === "design" && block.runsScript === true,
  );
}

function uniquePhaseId(existing: ReadonlyArray<CanvasPlanPhase>): CanvasPlanPhaseId {
  const used = new Set(existing.map((phase) => String(phase.phaseId)));
  for (let index = existing.length + 1; index < 10_000; index += 1) {
    const candidate = `phase-${index}`;
    if (!used.has(candidate)) return decodeCanvasPlanPhaseId(candidate);
  }
  return decodeCanvasPlanPhaseId(`phase-${globalThis.crypto.randomUUID().slice(0, 8)}`);
}

function uniqueTaskId(existing: ReadonlyArray<CanvasPlanTask>): CanvasPlanTaskId {
  const used = new Set(existing.map((task) => String(task.taskId)));
  for (let index = existing.length + 1; index < 10_000; index += 1) {
    const candidate = `task-${index}`;
    if (!used.has(candidate)) return decodeCanvasPlanTaskId(candidate);
  }
  return decodeCanvasPlanTaskId(`task-${globalThis.crypto.randomUUID().slice(0, 8)}`);
}

export function addBoardColumn(
  block: CanvasPlanBlock,
  rawTitle: string,
  phaseId?: string,
): BoardEditResult {
  const title = rawTitle.trim();
  if (title.length === 0) return { ok: false, message: t("Enter a column name.") };
  if (block.phases.length >= CANVAS_MAX_PLAN_PHASES) {
    return { ok: false, message: t("This board has reached its maximum number of columns.") };
  }
  const nextId =
    phaseId === undefined ? uniquePhaseId(block.phases) : decodeCanvasPlanPhaseId(phaseId);
  if (block.phases.some((phase) => String(phase.phaseId) === String(nextId))) {
    return { ok: false, message: t("That column already exists.") };
  }
  return {
    ok: true,
    block: {
      ...block,
      phases: [...block.phases, { phaseId: nextId, title }],
    },
  };
}

export function renameBoardColumn(
  block: CanvasPlanBlock,
  phaseId: CanvasPlanPhaseId,
  rawTitle: string,
): BoardEditResult {
  const title = rawTitle.trim();
  if (title.length === 0) return { ok: false, message: t("Enter a column name.") };
  if (!block.phases.some((phase) => String(phase.phaseId) === String(phaseId))) {
    return { ok: false, message: t("That column no longer exists.") };
  }
  const [first, ...rest] = block.phases.map((phase) =>
    String(phase.phaseId) === String(phaseId) ? { ...phase, title } : phase,
  );
  if (first === undefined) return { ok: false, message: t("A board needs at least one column.") };
  return { ok: true, block: { ...block, phases: [first, ...rest] } };
}

export function moveBoardColumn(
  block: CanvasPlanBlock,
  phaseId: CanvasPlanPhaseId,
  direction: "left" | "right",
): BoardEditResult {
  const index = block.phases.findIndex((phase) => String(phase.phaseId) === String(phaseId));
  if (index < 0) return { ok: false, message: t("That column no longer exists.") };
  const target = direction === "left" ? index - 1 : index + 1;
  if (target < 0 || target >= block.phases.length) return { ok: true, block };
  const next = [...block.phases];
  const current = next[index];
  const neighbour = next[target];
  if (current === undefined || neighbour === undefined) return { ok: true, block };
  next[index] = neighbour;
  next[target] = current;
  const [first, ...rest] = next;
  if (first === undefined) return { ok: false, message: t("A board needs at least one column.") };
  return { ok: true, block: { ...block, phases: [first, ...rest] } };
}

export function removeBoardColumn(
  block: CanvasPlanBlock,
  phaseId: CanvasPlanPhaseId,
): BoardEditResult {
  if (block.phases.length <= 1) {
    return { ok: false, message: t("A board must keep at least one column.") };
  }
  const index = block.phases.findIndex((phase) => String(phase.phaseId) === String(phaseId));
  if (index < 0) return { ok: false, message: t("That column no longer exists.") };
  const remaining = block.phases.filter((phase) => String(phase.phaseId) !== String(phaseId));
  const [first, ...rest] = remaining;
  if (first === undefined) {
    return { ok: false, message: t("A board must keep at least one column.") };
  }
  // Keep cards from a removed column by moving them into the nearest remaining
  // column so every task keeps a valid phaseId and no work disappears silently.
  const fallback = remaining[Math.max(0, index - 1)] ?? first;
  const tasks = block.tasks.map((task) =>
    String(task.phaseId) === String(phaseId) ? { ...task, phaseId: fallback.phaseId } : task,
  );
  return {
    ok: true,
    block: {
      ...block,
      phases: [first, ...rest],
      tasks,
    },
  };
}

export function addBoardCard(
  block: CanvasPlanBlock,
  input: {
    readonly phaseId: CanvasPlanPhaseId;
    readonly title: string;
    readonly notes?: string | undefined;
    readonly status?: CanvasPlanTaskStatus | undefined;
    readonly taskId?: string | undefined;
  },
): BoardEditResult {
  const title = input.title.trim();
  if (title.length === 0) return { ok: false, message: t("Enter a card title.") };
  if (block.tasks.length >= CANVAS_MAX_PLAN_TASKS) {
    return { ok: false, message: t("This board has reached its maximum number of cards.") };
  }
  if (!block.phases.some((phase) => String(phase.phaseId) === String(input.phaseId))) {
    return { ok: false, message: t("Choose an existing column for this card.") };
  }
  const nextId =
    input.taskId === undefined ? uniqueTaskId(block.tasks) : decodeCanvasPlanTaskId(input.taskId);
  const notes = input.notes?.trim() ?? "";
  const task: CanvasPlanTask = {
    taskId: nextId,
    phaseId: input.phaseId,
    title,
    status: input.status ?? "todo",
    ...(notes.length === 0 ? {} : { notes }),
  };
  return {
    ok: true,
    block: {
      ...block,
      tasks: [...block.tasks, task],
    },
  };
}

export function editBoardCard(
  block: CanvasPlanBlock,
  taskId: CanvasPlanTaskId,
  patch: {
    readonly title?: string | undefined;
    readonly notes?: string | undefined;
    readonly status?: CanvasPlanTaskStatus | undefined;
    readonly phaseId?: CanvasPlanPhaseId | undefined;
  },
): BoardEditResult {
  const existing = block.tasks.find((task) => String(task.taskId) === String(taskId));
  if (existing === undefined) return { ok: false, message: t("That card no longer exists.") };
  const nextTitle = patch.title === undefined ? existing.title : patch.title.trim();
  if (nextTitle.length === 0) return { ok: false, message: t("Enter a card title.") };
  const nextPhaseId = patch.phaseId ?? existing.phaseId;
  if (!block.phases.some((phase) => String(phase.phaseId) === String(nextPhaseId))) {
    return { ok: false, message: t("Choose an existing column for this card.") };
  }
  const { notes: existingNotes, ...withoutNotes } = existing;
  const resolvedNotes = patch.notes === undefined ? existingNotes : patch.notes.trim();
  const updated: CanvasPlanTask = {
    ...withoutNotes,
    phaseId: nextPhaseId,
    title: nextTitle,
    status: patch.status ?? existing.status,
    ...(resolvedNotes !== undefined && resolvedNotes.length > 0 ? { notes: resolvedNotes } : {}),
  };
  return {
    ok: true,
    block: {
      ...block,
      tasks: block.tasks.map((task) => (String(task.taskId) === String(taskId) ? updated : task)),
    },
  };
}

export function moveBoardCard(
  block: CanvasPlanBlock,
  taskId: CanvasPlanTaskId,
  target: {
    readonly phaseId?: CanvasPlanPhaseId | undefined;
    readonly status?: CanvasPlanTaskStatus | undefined;
    readonly direction?: "up" | "down" | undefined;
  },
): BoardEditResult {
  const existing = block.tasks.find((task) => String(task.taskId) === String(taskId));
  if (existing === undefined) return { ok: false, message: t("That card no longer exists.") };
  if (target.phaseId !== undefined || target.status !== undefined) {
    return editBoardCard(block, taskId, {
      ...(target.phaseId === undefined ? {} : { phaseId: target.phaseId }),
      ...(target.status === undefined ? {} : { status: target.status }),
    });
  }
  if (target.direction === undefined) return { ok: true, block };
  const samePhaseIndices = block.tasks
    .map((task, idx) => ({ task, idx }))
    .filter(({ task }) => String(task.phaseId) === String(existing.phaseId))
    .map(({ idx }) => idx);
  const pos = samePhaseIndices.findIndex(
    (idx) => String(block.tasks[idx]?.taskId) === String(taskId),
  );
  if (pos < 0) return { ok: true, block };
  const swapPos = target.direction === "up" ? pos - 1 : pos + 1;
  const fromIdx = samePhaseIndices[pos];
  const toIdx = samePhaseIndices[swapPos];
  if (fromIdx === undefined || toIdx === undefined) return { ok: true, block };
  const tasks = [...block.tasks];
  const first = tasks[fromIdx];
  const second = tasks[toIdx];
  if (first === undefined || second === undefined) return { ok: true, block };
  tasks[fromIdx] = second;
  tasks[toIdx] = first;
  return { ok: true, block: { ...block, tasks } };
}

export function removeBoardCard(block: CanvasPlanBlock, taskId: CanvasPlanTaskId): BoardEditResult {
  if (!block.tasks.some((task) => String(task.taskId) === String(taskId))) {
    return { ok: false, message: t("That card no longer exists.") };
  }
  const tasks = block.tasks
    .filter((task) => String(task.taskId) !== String(taskId))
    .map((task) => {
      if (task.dependsOn === undefined) return task;
      const filtered = task.dependsOn.filter((dep) => String(dep) !== String(taskId));
      if (filtered.length === task.dependsOn.length) return task;
      const { dependsOn: _dropped, ...rest } = task;
      return filtered.length === 0 ? rest : { ...rest, dependsOn: filtered };
    });
  return { ok: true, block: { ...block, tasks } };
}

/**
 * Build a validated `canvas-document-revise` command that replaces one plan
 * board block in the Canvas version. The server stamps the device actor on the
 * journal envelope and checks `actsAsHostPerson` before accepting.
 */
export function buildBoardDocumentReviseCommand(input: {
  readonly version: CanvasVersion;
  readonly updatedBlock: CanvasPlanBlock;
  readonly versionId?: string | undefined;
  readonly issuedAt?: string | undefined;
}): CanvasDocumentReviseCommand {
  const blocks: ReadonlyArray<CanvasBlock> = input.version.definition.blocks.map((block) =>
    String(block.blockId) === String(input.updatedBlock.blockId) ? input.updatedBlock : block,
  );
  return decodeCanvasDocumentReviseCommand({
    kind: "canvas-document-revise",
    canvasId: input.version.canvasId,
    versionId: decodeCanvasVersionId(input.versionId ?? globalThis.crypto.randomUUID()),
    blocks: [...blocks],
    ...(input.version.definition.directions === undefined
      ? {}
      : { directions: [...input.version.definition.directions] }),
    actor: { kind: "local-user", actorId: LOCAL_CANVAS_ACTOR_ID },
    expectedSequence: input.version.sequence,
    schemaVersion: CANVAS_SCHEMA_VERSION,
    issuedAt: decodeUtcTimestamp(input.issuedAt ?? new Date().toISOString()),
  });
}
