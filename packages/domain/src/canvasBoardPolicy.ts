import {
  CANVAS_MAX_DIAGRAM_NODES,
  CanvasDiagramBlock,
  CanvasDiagramNode,
  CanvasFlowBlock,
  CanvasFlowScreen,
  CanvasVersion,
  decodeCanvasVersion,
  type CanvasBlock,
} from "@octant/contracts/canvas";
import {
  CANVAS_COMMENT_BODY_MAX_CHARS,
  CANVAS_MAX_COMMENTS_PER_CANVAS,
  CANVAS_MAX_REPLIES_PER_COMMENT,
  CanvasComment,
  CanvasCommentAdded,
  CanvasCommentCommand,
  CanvasCommentDeleted,
  CanvasCommentEvent,
  CanvasCommentOrigin,
  CanvasCommentReplied,
  CanvasCommentReply,
  CanvasCommentResolved,
  CanvasCommentSentToAgent,
  CanvasDiagramLayoutReviseCommand,
  CanvasDiagramNodePosition,
  CanvasPlanTaskReviseCommand,
  decodeCanvasComment,
  decodeCanvasCommentCommand,
  decodeCanvasCommentReply,
  decodeCanvasDeckProposeCommand,
  decodeCanvasDiagramLayoutReviseCommand,
  decodeCanvasDocumentReviseCommand,
  decodeCanvasPlanTaskReviseCommand,
  type CanvasBlockEdit,
  type CanvasDeckProposeCommand,
  type CanvasDocumentReviseCommand,
} from "@octant/contracts/canvas-board";
import { proposeCanvasDeck } from "./canvasDeckProposal";
import { CANVAS_SCHEMA_VERSION, decodeCanvasVersionId } from "@octant/contracts/canvas";
import type { UtcTimestamp } from "@octant/contracts/events";
import { CanvasPolicyRejected, validateCanvasDefinition } from "./canvasPolicy";
import { applyCanvasDocumentSetup } from "./canvasRevisionPolicy";

export type CanvasBoardRejectionCode =
  | "malformed-request"
  | "stale-version"
  | "unauthorized"
  | "oversized-payload"
  | "comment-budget-exceeded"
  | "unknown-comment"
  | "duplicate-comment"
  | "duplicate-reply"
  | "reply-budget-exceeded"
  | "unknown-reply-target"
  | "not-a-diagram"
  | "unknown-node"
  | "missing-position"
  | "not-a-plan"
  | "unknown-task"
  | "nothing-to-present";

export interface CanvasBoardRejected {
  readonly kind: "rejected";
  readonly code: CanvasBoardRejectionCode;
  readonly message: string;
}

function reject(code: CanvasBoardRejectionCode, message: string): CanvasBoardRejected {
  return { kind: "rejected", code, message };
}

function isUserOrAgent(actor: { readonly kind: string }): boolean {
  return actor.kind === "local-user" || actor.kind === "agent";
}

// ── Comments ───────────────────────────────────────────────────────────────────

export interface CanvasCommentState {
  readonly comments: ReadonlyArray<CanvasComment>;
  readonly replies: ReadonlyArray<CanvasCommentReply>;
  readonly sequence: number;
}

export type CanvasCommentAdmitResult =
  | { readonly kind: "accepted"; readonly event: CanvasCommentAdded }
  | { readonly kind: "accepted"; readonly event: CanvasCommentReplied }
  | { readonly kind: "accepted"; readonly event: CanvasCommentResolved }
  | { readonly kind: "accepted"; readonly event: CanvasCommentDeleted }
  | { readonly kind: "accepted"; readonly event: CanvasCommentSentToAgent }
  | CanvasBoardRejected;

function findComment(
  comments: ReadonlyArray<CanvasComment>,
  commentId: string,
): CanvasComment | undefined {
  return comments.find((comment) => String(comment.commentId) === commentId);
}

function countReplies(replies: ReadonlyArray<CanvasCommentReply>, commentId: string): number {
  return replies.filter((reply) => String(reply.commentId) === commentId).length;
}

/**
 * Admit a Canvas comment command against the current board state.
 *
 * The result is a value, not an exception, so callers must handle refused,
 * stale, or oversized inputs before journaling any event. Authority checks
 * (host, project, thread) happen upstream on the server; this pure policy
 * validates shape, sequence, budgets, and referential integrity. `origin` is
 * the device the server authenticated the command from; it is recorded on
 * the comment beside the author, never taken from the command.
 */
export function admitCanvasCommentCommand(
  input: unknown,
  state: CanvasCommentState,
  origin?: CanvasCommentOrigin,
): CanvasCommentAdmitResult {
  const decodedCommand = decodeCanvasCommentCommand(input);
  if (decodedCommand._tag === "Failure") {
    return reject("malformed-request", "Artifact comment command is malformed.");
  }
  const command: CanvasCommentCommand = decodedCommand.success;

  if (command.expectedSequence !== state.sequence) {
    return reject("stale-version", "Artifact comment command targets a stale board sequence.");
  }

  switch (command.kind) {
    case "canvas-comment-add": {
      if (!isUserOrAgent(command.author)) {
        return reject("unauthorized", "Artifact comments must be authored by a user or agent.");
      }
      if (command.body.length > CANVAS_COMMENT_BODY_MAX_CHARS) {
        return reject("oversized-payload", "Artifact comment body exceeds the allowed length.");
      }
      if (state.comments.length >= CANVAS_MAX_COMMENTS_PER_CANVAS) {
        return reject(
          "comment-budget-exceeded",
          `Artifact cannot hold more than ${CANVAS_MAX_COMMENTS_PER_CANVAS} comments.`,
        );
      }
      if (findComment(state.comments, String(command.commentId)) !== undefined) {
        return reject("duplicate-comment", "Artifact comment id already exists.");
      }
      let comment: CanvasComment;
      try {
        comment = decodeCanvasComment({
          commentId: command.commentId,
          anchor: command.anchor,
          author: command.author,
          ...(origin === undefined ? {} : { origin }),
          ...(command.context === undefined ? {} : { context: command.context }),
          body: command.body,
          createdAt: command.issuedAt,
        });
      } catch {
        return reject("malformed-request", "Artifact comment entity is malformed.");
      }
      const event: CanvasCommentAdded = {
        canvasId: command.canvasId,
        comment,
        sequence: state.sequence + 1,
      };
      return { kind: "accepted", event };
    }
    case "canvas-comment-reply": {
      if (!isUserOrAgent(command.author)) {
        return reject(
          "unauthorized",
          "Artifact comment replies must be authored by a user or agent.",
        );
      }
      if (command.body.length > CANVAS_COMMENT_BODY_MAX_CHARS) {
        return reject(
          "oversized-payload",
          "Artifact comment reply body exceeds the allowed length.",
        );
      }
      const parent = findComment(state.comments, String(command.commentId));
      if (parent === undefined) {
        return reject(
          "unknown-reply-target",
          "Artifact reply targets a comment that does not exist.",
        );
      }
      if (state.replies.some((reply) => String(reply.replyId) === String(command.replyId))) {
        return reject("duplicate-reply", "Artifact comment reply id already exists.");
      }
      if (
        countReplies(state.replies, String(command.commentId)) >= CANVAS_MAX_REPLIES_PER_COMMENT
      ) {
        return reject(
          "reply-budget-exceeded",
          `Artifact comment cannot hold more than ${CANVAS_MAX_REPLIES_PER_COMMENT} replies.`,
        );
      }
      let reply: CanvasCommentReply;
      try {
        reply = decodeCanvasCommentReply({
          replyId: command.replyId,
          commentId: command.commentId,
          author: command.author,
          ...(origin === undefined ? {} : { origin }),
          body: command.body,
          createdAt: command.issuedAt,
        });
      } catch {
        return reject("malformed-request", "Artifact comment reply entity is malformed.");
      }
      const event: CanvasCommentReplied = {
        canvasId: command.canvasId,
        reply,
        sequence: state.sequence + 1,
      };
      return { kind: "accepted", event };
    }
    case "canvas-comment-resolve": {
      const target = findComment(state.comments, String(command.commentId));
      if (target === undefined) {
        return reject("unknown-comment", "Artifact comment to resolve does not exist.");
      }
      if (!isUserOrAgent(command.resolvedBy)) {
        return reject(
          "unauthorized",
          "Artifact comment resolution must be performed by a user or agent.",
        );
      }
      const event: CanvasCommentResolved = {
        canvasId: command.canvasId,
        commentId: command.commentId,
        resolvedBy: command.resolvedBy,
        resolvedAt: command.issuedAt,
        sequence: state.sequence + 1,
      };
      return { kind: "accepted", event };
    }
    case "canvas-comment-delete": {
      const target = findComment(state.comments, String(command.commentId));
      if (target === undefined) {
        return reject("unknown-comment", "Artifact comment to delete does not exist.");
      }
      if (!isUserOrAgent(command.deletedBy)) {
        return reject(
          "unauthorized",
          "Artifact comment deletion must be performed by a user or agent.",
        );
      }
      const event: CanvasCommentDeleted = {
        canvasId: command.canvasId,
        commentId: command.commentId,
        deletedBy: command.deletedBy,
        deletedAt: command.issuedAt,
        sequence: state.sequence + 1,
      };
      return { kind: "accepted", event };
    }
    case "canvas-comment-send-to-agent": {
      const target = findComment(state.comments, String(command.commentId));
      if (target === undefined) {
        return reject("unknown-comment", "Artifact comment to send to the agent does not exist.");
      }
      if (!isUserOrAgent(command.sentBy)) {
        return reject(
          "unauthorized",
          "Artifact comments are sent to the agent by a user or agent.",
        );
      }
      const event: CanvasCommentSentToAgent = {
        canvasId: command.canvasId,
        commentId: command.commentId,
        sentBy: command.sentBy,
        canvasSequence: command.canvasSequence,
        sentAt: command.issuedAt,
        sequence: state.sequence + 1,
      };
      return { kind: "accepted", event };
    }
  }
}

export const EMPTY_CANVAS_COMMENT_STATE: CanvasCommentState = {
  comments: [],
  replies: [],
  sequence: 0,
};

/**
 * Fold one journaled comment event into board state.
 *
 * Replay applies events in journal order; an event whose sequence is not the
 * next one is ignored, so re-applying a frame or replaying a stale batch never
 * duplicates a comment or moves the sequence backwards. A delete removes the
 * comment and its replies: the journal keeps the fact, the projection does
 * not keep the text.
 */
export function applyCanvasCommentEvent(
  state: CanvasCommentState,
  event: CanvasCommentEvent,
): CanvasCommentState {
  if (event.event.sequence !== state.sequence + 1) return state;
  const sequence = event.event.sequence;
  switch (event.kind) {
    case "added":
      return { ...state, sequence, comments: [...state.comments, event.event.comment] };
    case "replied":
      return { ...state, sequence, replies: [...state.replies, event.event.reply] };
    case "resolved": {
      const commentId = String(event.event.commentId);
      return {
        ...state,
        sequence,
        comments: state.comments.map((comment) =>
          String(comment.commentId) === commentId
            ? {
                ...comment,
                resolvedAt: event.event.resolvedAt,
                resolvedBy: event.event.resolvedBy,
              }
            : comment,
        ),
      };
    }
    case "deleted": {
      const commentId = String(event.event.commentId);
      return {
        sequence,
        comments: state.comments.filter((comment) => String(comment.commentId) !== commentId),
        replies: state.replies.filter((reply) => String(reply.commentId) !== commentId),
      };
    }
    case "sent-to-agent": {
      // A later send replaces the earlier request: the newest Canvas sequence
      // is the one a revision must come after to count as addressing it.
      const commentId = String(event.event.commentId);
      return {
        ...state,
        sequence,
        comments: state.comments.map((comment) =>
          String(comment.commentId) === commentId
            ? {
                ...comment,
                sentToAgent: {
                  canvasSequence: event.event.canvasSequence,
                  sentAt: event.event.sentAt,
                },
              }
            : comment,
        ),
      };
    }
  }
}

// ── Diagram layout revision ──────────────────────────────────────────────────

export interface CanvasDiagramLayoutRevisionResult {
  readonly kind: "accepted";
  readonly next: CanvasVersion;
}

export type CanvasDiagramLayoutRevisionAdmitResult =
  | CanvasDiagramLayoutRevisionResult
  | CanvasBoardRejected;

function isDiagramBlock(block: CanvasBlock): block is CanvasDiagramBlock {
  return block.kind === "diagram";
}

function isFlowBlock(block: CanvasBlock): block is CanvasFlowBlock {
  return block.kind === "flow";
}

function applyNodePositions(
  block: CanvasDiagramBlock,
  positions: ReadonlyArray<CanvasDiagramNodePosition>,
): CanvasDiagramBlock {
  const positionMap = new Map(positions.map((position) => [String(position.nodeId), position]));
  const updatedNodes: CanvasDiagramNode[] = block.nodes.map((node) => {
    const position = positionMap.get(String(node.nodeId));
    if (position === undefined) return node;
    return {
      ...node,
      x: position.x,
      y: position.y,
      positioned: true,
    };
  });
  return {
    ...block,
    layout: "manual",
    nodes: updatedNodes,
  };
}

function applyScreenPositions(
  block: CanvasFlowBlock,
  positions: ReadonlyArray<CanvasDiagramNodePosition>,
): CanvasFlowBlock {
  const positionMap = new Map(positions.map((position) => [String(position.nodeId), position]));
  const updatedScreens: CanvasFlowScreen[] = block.screens.map((screen) => {
    const position = positionMap.get(String(screen.screenId));
    if (position === undefined) return screen;
    return {
      ...screen,
      x: position.x,
      y: position.y,
      positioned: true,
    };
  });
  return {
    ...block,
    layout: "manual",
    screens: updatedScreens,
  };
}

function replaceBlock(
  blocks: ReadonlyArray<CanvasBlock>,
  blockId: string,
  replacement: CanvasBlock,
): ReadonlyArray<CanvasBlock> {
  return blocks.map((block) => (String(block.blockId) === blockId ? replacement : block));
}

/**
 * Apply an immutable board layout revision to a Canvas version. The target is
 * a board — a diagram's nodes or a flow's screens — and the positions apply
 * as journaled manual placement.
 *
 * The command carries only the requested node or screen positions. The policy
 * verifies that the actor is a user or agent, the target block is a board,
 * every positioned node or screen exists, and the resulting definition still
 * passes the Canvas budget and cross-reference policy. The next version keeps
 * the same version identity rules as any other version append.
 */
export function admitCanvasDiagramLayoutRevision(
  input: unknown,
  current: CanvasVersion,
  nextVersionId: unknown,
  now: UtcTimestamp,
): CanvasDiagramLayoutRevisionAdmitResult {
  let command: CanvasDiagramLayoutReviseCommand;
  try {
    command = decodeCanvasDiagramLayoutReviseCommand(input);
  } catch {
    return reject("malformed-request", "Artifact diagram layout revision command is malformed.");
  }

  if (!isUserOrAgent(command.actor)) {
    return reject("unauthorized", "Artifact layout revision must be authored by a user or agent.");
  }

  if (command.expectedSequence !== current.sequence) {
    return reject(
      "stale-version",
      "Artifact diagram layout revision targets a stale artifact sequence.",
    );
  }

  let decodedNextVersionId: ReturnType<typeof decodeCanvasVersionId>;
  try {
    decodedNextVersionId = decodeCanvasVersionId(nextVersionId);
  } catch {
    return reject("malformed-request", "Artifact diagram layout revision version id is invalid.");
  }

  if (String(command.canvasId) !== String(current.canvasId)) {
    return reject("malformed-request", "Artifact layout revision targets a different artifact.");
  }
  if (String(command.versionId) !== String(decodedNextVersionId)) {
    return reject("malformed-request", "Artifact layout revision targets a different new version.");
  }
  if (String(decodedNextVersionId) === String(current.versionId)) {
    return reject("malformed-request", "Artifact layout revision must create a new version id.");
  }

  const block = current.definition.blocks.find(
    (candidate) => String(candidate.blockId) === String(command.blockId),
  );
  if (block === undefined || (!isDiagramBlock(block) && !isFlowBlock(block))) {
    return reject("not-a-diagram", "Artifact layout revision target is not a board block.");
  }

  const nodeIds = new Set(
    isDiagramBlock(block)
      ? block.nodes.map((node) => String(node.nodeId))
      : block.screens.map((screen) => String(screen.screenId)),
  );
  if (command.positions.length > CANVAS_MAX_DIAGRAM_NODES) {
    return reject(
      "oversized-payload",
      `Artifact diagram layout revision positions exceed the node budget of ${CANVAS_MAX_DIAGRAM_NODES}.`,
    );
  }
  for (const position of command.positions) {
    if (!nodeIds.has(String(position.nodeId))) {
      return reject("unknown-node", "Artifact diagram layout revision positions an unknown node.");
    }
  }

  const revisedBlock = isDiagramBlock(block)
    ? applyNodePositions(block, command.positions)
    : applyScreenPositions(block, command.positions);
  const revisedDefinition = {
    ...current.definition,
    blocks: replaceBlock(current.definition.blocks, String(command.blockId), revisedBlock),
  };

  let validatedDefinition: typeof current.definition;
  try {
    validatedDefinition = validateCanvasDefinition(revisedDefinition);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Artifact definition validation failed.";
    return reject("oversized-payload", message);
  }

  const next: CanvasVersion = {
    schemaVersion: current.schemaVersion,
    canvasId: current.canvasId,
    versionId: decodedNextVersionId,
    sequence: current.sequence + 1,
    definition: validatedDefinition,
    createdBy: command.actor,
    createdAt: now,
  };

  try {
    decodeCanvasVersion(next);
  } catch {
    return reject(
      "malformed-request",
      "Artifact diagram layout revision produced an invalid version.",
    );
  }

  return { kind: "accepted", next };
}

// ── Plan task revision ───────────────────────────────────────────────────────

/**
 * Record a person's change to one plan task's status as a new immutable
 * version. Only that task's status changes; the agent sees it when it next
 * reads the Canvas, because every revision shares one history.
 */
export function admitCanvasPlanTaskRevision(
  input: unknown,
  current: CanvasVersion,
  nextVersionId: unknown,
  now: UtcTimestamp,
): CanvasDiagramLayoutRevisionAdmitResult {
  let command: CanvasPlanTaskReviseCommand;
  try {
    command = decodeCanvasPlanTaskReviseCommand(input);
  } catch {
    return reject("malformed-request", "Artifact plan task revision command is malformed.");
  }
  if (!isUserOrAgent(command.actor)) {
    return reject(
      "unauthorized",
      "Artifact plan task revision must be authored by a user or agent.",
    );
  }
  if (command.expectedSequence !== current.sequence) {
    return reject(
      "stale-version",
      "Artifact plan task revision targets a stale artifact sequence.",
    );
  }
  let decodedNextVersionId: ReturnType<typeof decodeCanvasVersionId>;
  try {
    decodedNextVersionId = decodeCanvasVersionId(nextVersionId);
  } catch {
    return reject("malformed-request", "Artifact plan task revision version id is invalid.");
  }
  if (
    String(command.canvasId) !== String(current.canvasId) ||
    String(command.versionId) !== String(decodedNextVersionId) ||
    String(decodedNextVersionId) === String(current.versionId)
  ) {
    return reject("malformed-request", "Artifact plan task revision targets the wrong version.");
  }

  const block = current.definition.blocks.find(
    (candidate) => String(candidate.blockId) === String(command.blockId),
  );
  if (block?.kind !== "plan") {
    return reject("not-a-plan", "Artifact plan task revision target is not a plan block.");
  }
  if (!block.tasks.some((task) => String(task.taskId) === String(command.taskId))) {
    return reject(
      "unknown-task",
      "Artifact plan task revision names a task the plan does not hold.",
    );
  }
  const revisedBlock: CanvasBlock = {
    ...block,
    tasks: block.tasks.map((task) =>
      String(task.taskId) === String(command.taskId) ? { ...task, status: command.status } : task,
    ),
  };

  let validatedDefinition: typeof current.definition;
  try {
    validatedDefinition = validateCanvasDefinition({
      ...current.definition,
      blocks: replaceBlock(current.definition.blocks, String(command.blockId), revisedBlock),
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Artifact definition validation failed.";
    return reject("oversized-payload", message);
  }

  const next: CanvasVersion = {
    schemaVersion: current.schemaVersion,
    canvasId: current.canvasId,
    versionId: decodedNextVersionId,
    sequence: current.sequence + 1,
    definition: validatedDefinition,
    createdBy: command.actor,
    createdAt: now,
  };
  try {
    decodeCanvasVersion(next);
  } catch {
    return reject("malformed-request", "Artifact plan task revision produced an invalid version.");
  }
  return { kind: "accepted", next };
}

/**
 * Record a person's one-click deck proposal as a new immutable version: the
 * pure proposer derives the deck from the document's own screens and
 * readings, the deck's block id is made unique among the document's blocks,
 * and the whole definition revalidates, so the proposal journals only what
 * the person could have authored by hand.
 */
export function admitCanvasDeckProposal(
  input: unknown,
  current: CanvasVersion,
  nextVersionId: unknown,
  now: UtcTimestamp,
): CanvasDiagramLayoutRevisionAdmitResult {
  let command: CanvasDeckProposeCommand;
  try {
    command = decodeCanvasDeckProposeCommand(input);
  } catch {
    return reject("malformed-request", "Artifact deck proposal is malformed.");
  }
  if (!isUserOrAgent(command.actor)) {
    return reject("unauthorized", "Artifact deck proposal must be authored by a user or agent.");
  }
  if (command.expectedSequence !== current.sequence) {
    return reject("stale-version", "Artifact deck proposal targets a stale artifact sequence.");
  }
  let decodedNextVersionId: ReturnType<typeof decodeCanvasVersionId>;
  try {
    decodedNextVersionId = decodeCanvasVersionId(nextVersionId);
  } catch {
    return reject("malformed-request", "Artifact deck proposal version id is invalid.");
  }
  if (
    String(command.canvasId) !== String(current.canvasId) ||
    String(command.versionId) !== String(decodedNextVersionId) ||
    String(decodedNextVersionId) === String(current.versionId)
  ) {
    return reject("malformed-request", "Artifact deck proposal targets the wrong version.");
  }
  const deck = proposeCanvasDeck(current.definition);
  if (deck === undefined) {
    return reject(
      "nothing-to-present",
      "This artifact has too little to present: a deck needs at least two screens or readings that nothing else already places.",
    );
  }
  // The proposer already chose a block id the document has not taken and
  // kept to the deck's budgets; the whole definition revalidates, so the
  // proposal journals only what the person could have written by hand.
  const { omitted: _omitted, ...proposed } = deck;
  let validatedDefinition: typeof current.definition;
  try {
    // A deck exists from its own schema version on, so a document written
    // before it is declared at the current version once it holds one.
    validatedDefinition = validateCanvasDefinition({
      ...current.definition,
      schemaVersion: CANVAS_SCHEMA_VERSION,
      blocks: [...current.definition.blocks, { schemaVersion: CANVAS_SCHEMA_VERSION, ...proposed }],
    });
  } catch (error) {
    if (error instanceof CanvasPolicyRejected && error.code === "payload-budget-exceeded") {
      return reject("oversized-payload", error.message);
    }
    return reject(
      "malformed-request",
      error instanceof Error ? error.message : "Artifact deck proposal failed validation.",
    );
  }
  const next: CanvasVersion = {
    schemaVersion: current.schemaVersion,
    canvasId: current.canvasId,
    versionId: decodedNextVersionId,
    sequence: current.sequence + 1,
    definition: validatedDefinition,
    createdBy: command.actor,
    createdAt: now,
  };
  try {
    decodeCanvasVersion(next);
  } catch {
    return reject("malformed-request", "Artifact deck proposal produced an invalid version.");
  }
  return { kind: "accepted", next };
}

/**
 * Admit a person's direct structured document edit (inline Markdown, heading,
 * callout, block insert/reorder/delete, or title change) as one immutable
 * Canvas version.
 */
export function admitCanvasDocumentRevision(
  input: unknown,
  current: CanvasVersion,
  nextVersionId: unknown,
  now: UtcTimestamp,
): CanvasDiagramLayoutRevisionAdmitResult {
  let command: CanvasDocumentReviseCommand;
  try {
    command = decodeCanvasDocumentReviseCommand(input);
  } catch {
    return reject("malformed-request", "Artifact document revision is malformed.");
  }
  if (!isUserOrAgent(command.actor)) {
    return reject(
      "unauthorized",
      "Artifact document revision must be authored by a user or agent.",
    );
  }
  if (command.expectedSequence !== current.sequence) {
    return reject("stale-version", "Artifact document revision targets a stale sequence.");
  }
  let decodedNextVersionId: ReturnType<typeof decodeCanvasVersionId>;
  try {
    decodedNextVersionId = decodeCanvasVersionId(nextVersionId);
  } catch {
    return reject("malformed-request", "Artifact document revision version id is invalid.");
  }
  if (
    String(command.canvasId) !== String(current.canvasId) ||
    String(command.versionId) !== String(decodedNextVersionId) ||
    String(decodedNextVersionId) === String(current.versionId)
  ) {
    return reject("malformed-request", "Artifact document revision targets the wrong version.");
  }
  let validatedDefinition: typeof current.definition;
  try {
    const revised = {
      ...current.definition,
      schemaVersion: CANVAS_SCHEMA_VERSION,
      ...(command.title === undefined ? {} : { title: command.title }),
      blocks: [...command.blocks],
      ...(command.directions === undefined ? {} : { directions: [...command.directions] }),
    };
    validatedDefinition = validateCanvasDefinition(
      command.document === undefined
        ? revised
        : applyCanvasDocumentSetup(revised, command.document),
    );
  } catch (error) {
    if (error instanceof CanvasPolicyRejected && error.code === "payload-budget-exceeded") {
      return reject("oversized-payload", error.message);
    }
    return reject(
      "malformed-request",
      error instanceof Error ? error.message : "Artifact document revision failed validation.",
    );
  }
  const next: CanvasVersion = {
    schemaVersion: CANVAS_SCHEMA_VERSION,
    canvasId: current.canvasId,
    versionId: decodedNextVersionId,
    sequence: current.sequence + 1,
    definition: validatedDefinition,
    createdBy: command.actor,
    createdAt: now,
  };
  try {
    decodeCanvasVersion(next);
  } catch {
    return reject("malformed-request", "Artifact document revision produced an invalid version.");
  }
  return { kind: "accepted", next };
}

/**
 * Apply targeted block edits (`replace`, `insert-after`, `delete`, `move`) to
 * an existing Canvas block list without rewriting untouched blocks. Fails
 * closed when a named target block id is missing.
 */
export function applyCanvasBlockEdits(
  blocks: ReadonlyArray<CanvasVersion["definition"]["blocks"][number]>,
  edits: ReadonlyArray<CanvasBlockEdit>,
):
  | {
      readonly ok: true;
      readonly blocks: ReadonlyArray<CanvasVersion["definition"]["blocks"][number]>;
    }
  | { readonly ok: false; readonly message: string } {
  const next = [...blocks];
  for (const edit of edits) {
    switch (edit.op) {
      case "replace": {
        const index = next.findIndex((b) => String(b.blockId) === String(edit.blockId));
        if (index < 0) {
          return { ok: false, message: `Block "${String(edit.blockId)}" does not exist.` };
        }
        next[index] = edit.block;
        break;
      }
      case "insert-after": {
        if (edit.afterBlockId === undefined) {
          next.push(edit.block);
        } else {
          const index = next.findIndex((b) => String(b.blockId) === String(edit.afterBlockId));
          if (index < 0) {
            return {
              ok: false,
              message: `Anchor block "${String(edit.afterBlockId)}" does not exist.`,
            };
          }
          next.splice(index + 1, 0, edit.block);
        }
        break;
      }
      case "delete": {
        const index = next.findIndex((b) => String(b.blockId) === String(edit.blockId));
        if (index < 0) {
          return { ok: false, message: `Block "${String(edit.blockId)}" does not exist.` };
        }
        next.splice(index, 1);
        break;
      }
      case "move": {
        const from = next.findIndex((b) => String(b.blockId) === String(edit.blockId));
        if (from < 0) {
          return { ok: false, message: `Block "${String(edit.blockId)}" does not exist.` };
        }
        const [moved] = next.splice(from, 1);
        if (moved === undefined) break;
        if (edit.afterBlockId === undefined) {
          next.unshift(moved);
        } else {
          const after = next.findIndex((b) => String(b.blockId) === String(edit.afterBlockId));
          if (after < 0) {
            return {
              ok: false,
              message: `Anchor block "${String(edit.afterBlockId)}" does not exist.`,
            };
          }
          next.splice(after + 1, 0, moved);
        }
        break;
      }
    }
  }
  return { ok: true, blocks: next };
}
