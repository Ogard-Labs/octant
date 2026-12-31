import {
  CANVAS_COMMENT_BODY_MAX_CHARS,
  CANVAS_COMMENT_MAX_PARTS,
  canvasCommentAnchorParts,
  decodeCanvasCommentAnchor,
  decodeCanvasCommentId,
  decodeCanvasCommentReplyId,
  type CanvasCommentAnchor,
  type CanvasCommentCommand,
  type CanvasCommentCommandResult,
  type CanvasCommentPartAnchor,
  type CanvasCommentThread,
  type CanvasCommentsOutcome,
} from "@octant/contracts/canvas-board";
import {
  canvasTableRowCells,
  canvasTableRowId,
  decodeCanvasNodeId,
  type CanvasActor,
  type CanvasDefinition,
  type CanvasId,
} from "@octant/contracts/canvas";
import type { CanvasVersionHistoryEntry } from "@octant/contracts/canvas-revision";
import { decodeUtcTimestamp } from "@octant/contracts/events";
import { MARKDOWN_TARGET } from "@octant/domain/markdown-words";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { absoluteTimeFormatter, relativeTimeLabel } from "../lib/relativeTime";
import { canvasBlockLabel } from "./canvasBlockLabel";
import { canvasTableRowLabel } from "./blocks/TableBlock";
import { canvasCommentAgentState } from "./canvasCommentAgentTurn";
import { numberSameNames } from "./numberSameNames";
import {
  canvasAnchorInputOfMark,
  canvasMarkLabel,
  canvasMarkOfAnchor,
  type CanvasCommentMark,
} from "./canvasTools";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantTextarea } from "../ui/base/OctantTextarea";
import { OctantToggleGroup, OctantToggleGroupItem } from "../ui/base/OctantToggleGroup";
import { OctantAlert } from "../ui/base/OctantAlert";
import { Bot, Check, Trash2, User, X } from "../ui/icons";

export interface CanvasCommentsPanelProps {
  readonly canvasId: CanvasId;
  readonly definition: CanvasDefinition;
  /**
   * The person sending these comments. The host replaces it with its own
   * person and stamps the device, so the field cannot make a comment an agent's.
   */
  readonly author: CanvasActor;
  readonly load: (canvasId: CanvasId) => Promise<CanvasCommentsOutcome>;
  readonly send: (command: CanvasCommentCommand) => Promise<CanvasCommentCommandResult>;
  /**
   * The block a reader opened comments from. The list narrows to that block's
   * threads and a new comment lands on it until the reader shows them all.
   */
  readonly focusedBlockId?: string;
  /**
   * The table row, inside the focused block, a reader opened comments from.
   * The list narrows to that row's threads and a new comment lands on it.
   */
  readonly focusedRowId?: string;
  /**
   * The node or edge, inside the focused block, a reader pointed at. The list
   * narrows to its threads and a new comment lands on it.
   */
  readonly focusedPart?: { readonly kind: "node" | "edge"; readonly id: string };
  /**
   * How many times a reader has opened the drawer on a part. Opened again on
   * the same one, a new comment lands there again, whatever was picked since.
   */
  readonly openings?: number;
  /**
   * An area a reader has just marked on a block. The next comment lands on
   * it unless the reader picks another anchor, which gives the area up.
   */
  readonly draftMark?: CanvasCommentMark;
  /** The marked area was commented on or given up. */
  readonly onDraftMarkDone?: () => void;
  readonly onShowAllBlocks?: () => void;
  /** Every journaled thread, reported whenever the host's list is reloaded. */
  readonly onThreadsChange?: (threads: ReadonlyArray<CanvasCommentThread>) => void;
  /**
   * Hands an open thread to the agent of the Canvas's owning thread as its
   * next turn. Present only when the person can reach that thread; without
   * it no comment offers Send to agent. Resolves with the Canvas sequence the
   * request was made against once the turn is on its way.
   */
  readonly onSendToAgent?: (
    thread: CanvasCommentThread,
    anchorLabel: string,
  ) => Promise<
    | { readonly status: "sent"; readonly canvasSequence: number }
    | { readonly status: "refused"; readonly message: string }
  >;
  /**
   * Hands every open comment not already with the agent to it in one turn.
   * Present only where Send to agent is; resolves as that does.
   */
  readonly onAddressComments?: (
    threads: ReadonlyArray<{ readonly thread: CanvasCommentThread; readonly anchorLabel: string }>,
  ) => Promise<
    | { readonly status: "sent"; readonly canvasSequence: number }
    | { readonly status: "refused"; readonly message: string }
  >;
  /** The Canvas's versions, from which a sent comment reads whether a revision answered it. */
  readonly history?: ReadonlyArray<CanvasVersionHistoryEntry>;
  /** Current version on screen, recorded on new comments for context replay. */
  readonly currentVersionId?: CanvasId | string;
  readonly currentSequence?: number;
  /** Reopens the Canvas at the version/viewport recorded on a comment. */
  readonly onOpenInContext?: (
    context: NonNullable<CanvasCommentThread["comment"]["context"]>,
  ) => void;
  /** Opens a non-disruptive diff comparing the addressing version against its predecessor. */
  readonly onShowChange?: (versionId: string) => void;
}

type CommentFilter = "open" | "resolved" | "all";

const FILTERS: ReadonlyArray<{ readonly id: CommentFilter; readonly label: string }> = [
  { id: "open", label: "Open" },
  { id: "resolved", label: "Resolved" },
  { id: "all", label: "All" },
];

export interface AnchorChoice {
  readonly id: string;
  readonly label: string;
  readonly anchor: CanvasCommentAnchor;
}

const OPENING_LENGTH = 48;
const LINK = new RegExp(String.raw`!?\[([^\]]*)\]${MARKDOWN_TARGET}`, "gu");

/**
 * A text's first words, as a comment on it names it: a document has many texts
 * and "Rich text" said nothing about which. Marks, links and line starts are
 * left out, and a long opening ends at a word.
 */
function openingWords(text: string): string | undefined {
  for (const raw of text.split("\n")) {
    const line = raw
      .replace(/^\s*(?:#+|>|[-*+]|\d+[.)])\s+/u, "")
      .replace(LINK, "$1")
      .replace(/[*_`~]/gu, "")
      .replace(/\s+/gu, " ")
      .trim();
    if (!/[\p{L}\p{N}]/u.test(line)) continue;
    if (line.length <= OPENING_LENGTH) return line;
    const cut = line.lastIndexOf(" ", OPENING_LENGTH);
    return `${line.slice(0, cut > 0 ? cut : OPENING_LENGTH)}…`;
  }
  return undefined;
}

/**
 * Every place the Canvas takes a comment by name: each block, and the nodes,
 * edges, and rows the comment contract can anchor to. Two that would read the
 * same are counted in the order they stand, so whatever names a part from here
 * says which one it is.
 */
export function canvasCommentAnchorChoices(
  definition: CanvasDefinition,
): ReadonlyArray<AnchorChoice> {
  const choices = namedParts(definition);
  const labels = numberSameNames(choices.map((choice) => choice.label));
  return choices.map((choice, index) => ({ ...choice, label: labels[index] ?? choice.label }));
}

function namedParts(definition: CanvasDefinition): ReadonlyArray<AnchorChoice> {
  const choices: AnchorChoice[] = [];
  for (const block of definition.blocks) {
    const blockLabel =
      (block.kind === "rich-text" ? openingWords(block.text) : undefined) ??
      canvasBlockLabel(block);
    choices.push({
      id: `block:${String(block.blockId)}`,
      label: blockLabel,
      anchor: { kind: "block", blockId: block.blockId },
    });
    if (block.kind === "diagram") {
      for (const node of block.nodes) {
        choices.push({
          id: `node:${String(block.blockId)}:${String(node.nodeId)}`,
          label: `Board · ${node.label}`,
          anchor: { kind: "node", blockId: block.blockId, nodeId: node.nodeId },
        });
      }
    }
    if (block.kind === "sequence") {
      for (const participant of block.participants) {
        choices.push({
          id: `node:${String(block.blockId)}:${String(participant.participantId)}`,
          label: `Sequence · ${participant.label}`,
          anchor: { kind: "node", blockId: block.blockId, nodeId: participant.participantId },
        });
      }
      for (const message of block.messages) {
        choices.push({
          id: `edge:${String(block.blockId)}:${String(message.messageId)}`,
          label: `Sequence · ${message.label}`,
          anchor: { kind: "edge", blockId: block.blockId, edgeId: message.messageId },
        });
      }
    }
    if (block.kind === "state") {
      for (const state of block.states) {
        choices.push({
          id: `node:${String(block.blockId)}:${String(state.stateId)}`,
          label: `State · ${state.label}`,
          anchor: { kind: "node", blockId: block.blockId, nodeId: state.stateId },
        });
      }
      for (const transition of block.transitions) {
        choices.push({
          id: `edge:${String(block.blockId)}:${String(transition.transitionId)}`,
          label: `State · ${transition.label}`,
          anchor: { kind: "edge", blockId: block.blockId, edgeId: transition.transitionId },
        });
      }
    }
    if (block.kind === "er") {
      for (const entity of block.entities) {
        choices.push({
          id: `node:${String(block.blockId)}:${String(entity.entityId)}`,
          label: `Entity · ${entity.label}`,
          anchor: { kind: "node", blockId: block.blockId, nodeId: entity.entityId },
        });
      }
      for (const relationship of block.relationships) {
        choices.push({
          id: `edge:${String(block.blockId)}:${String(relationship.relationshipId)}`,
          label: `Relationship · ${relationship.sourceCardinality} to ${relationship.targetCardinality}`,
          anchor: {
            kind: "edge",
            blockId: block.blockId,
            edgeId: relationship.relationshipId,
          },
        });
      }
    }
    if (block.kind === "swimlane") {
      for (const step of block.steps) {
        choices.push({
          id: `node:${String(block.blockId)}:${String(step.stepId)}`,
          label: `Step · ${step.label}`,
          anchor: { kind: "node", blockId: block.blockId, nodeId: step.stepId },
        });
      }
      for (const connection of block.connections) {
        choices.push({
          id: `edge:${String(block.blockId)}:${String(connection.connectionId)}`,
          label: `Connection · ${connection.label ?? "step"}`,
          anchor: { kind: "edge", blockId: block.blockId, edgeId: connection.connectionId },
        });
      }
    }
    if (block.kind === "table") {
      // Only a row that names itself can take a comment: an index would move
      // the comment to another row when the reader sorts or the agent revises.
      for (const row of block.rows) {
        const rowId = canvasTableRowId(row);
        if (rowId === undefined) continue;
        choices.push({
          id: `row:${String(block.blockId)}:${String(rowId)}`,
          label: `Row · ${canvasTableRowLabel(block, canvasTableRowCells(row))}`,
          anchor: { kind: "row", blockId: block.blockId, rowId },
        });
      }
    }
    if (block.kind === "comparison-matrix") {
      // A cell has no anchor of its own in the board contract, so a comment on
      // one sits on its option's column or its criterion's row.
      for (const option of block.options) {
        choices.push({
          id: `node:${String(block.blockId)}:${String(option.optionId)}`,
          label: `Option · ${option.label}`,
          anchor: { kind: "node", blockId: block.blockId, nodeId: option.optionId },
        });
      }
      for (const criterion of block.criteria) {
        choices.push({
          id: `node:${String(block.blockId)}:${String(criterion.criterionId)}`,
          label: `Criterion · ${criterion.label}`,
          anchor: { kind: "node", blockId: block.blockId, nodeId: criterion.criterionId },
        });
      }
    }
    if (block.kind === "mockup") {
      // Every mockup node can carry a comment; annotated callouts keep their
      // callout number prefix so numbered review items stay easy to find.
      const calloutIndex = new Map<string, number>();
      (block.annotations ?? []).forEach((annotation, index) => {
        calloutIndex.set(String(annotation.nodeId), index + 1);
      });
      for (const node of block.nodes) {
        const nodeId = String(node.nodeId);
        const callout = calloutIndex.get(nodeId);
        choices.push({
          id: `node:${String(block.blockId)}:${nodeId}`,
          label:
            callout !== undefined
              ? `Callout ${String(callout)} · ${node.label}`
              : `Mockup · ${node.label}`,
          anchor: { kind: "node", blockId: block.blockId, nodeId: decodeCanvasNodeId(nodeId) },
        });
      }
    }
    if (block.kind === "design") {
      for (const frame of block.frames) {
        choices.push({
          id: `frame:${String(block.blockId)}:${String(frame.frameId)}`,
          label: `Frame · ${frame.title}`,
          anchor: { kind: "frame", blockId: block.blockId, frameId: frame.frameId },
        });
      }
    }
    if (block.kind === "mindmap") {
      for (const node of block.nodes) {
        choices.push({
          id: `node:${String(block.blockId)}:${String(node.nodeId)}`,
          label: `Topic · ${node.label}`,
          anchor: { kind: "node", blockId: block.blockId, nodeId: node.nodeId },
        });
      }
    }
    if (block.kind === "whiteboard") {
      for (const item of block.items) {
        const said =
          item.type === "image"
            ? (definition.blocks
                .filter((candidate) => candidate.kind === "image")
                .find((candidate) => String(candidate.blockId) === String(item.imageBlockId))
                ?.alt ?? "A picture")
            : item.type === "shape"
              ? (item.label ?? `A ${item.shape}`)
              : item.text;
        const words = said.length > 60 ? `${said.slice(0, 59).trimEnd()}…` : said;
        const kind =
          item.type === "note"
            ? "Note"
            : item.type === "shape"
              ? "Shape"
              : item.type === "image"
                ? "Image"
                : "Text";
        choices.push({
          id: `node:${String(block.blockId)}:${String(item.itemId)}`,
          label: `${kind} · ${words}`,
          anchor: { kind: "node", blockId: block.blockId, nodeId: item.itemId },
        });
      }
    }
  }
  return choices;
}

const PARTS_LIST = new Intl.ListFormat("en", { type: "conjunction" });

/**
 * What a comment is on, as the drawer and the agent's prompt name it. A
 * comment on several parts names each it still finds, and says how many left
 * the Canvas; one whose parts all left reads as no longer on the canvas.
 */
export function canvasCommentAnchorLabel(
  anchor: CanvasCommentAnchor,
  choices: ReadonlyArray<AnchorChoice>,
): string {
  if (anchor.kind === "parts") {
    const labels = anchor.parts.flatMap((part) => {
      const match = choices.find((choice) => sameAnchor(choice.anchor, part));
      return match === undefined ? [] : [match.label];
    });
    if (labels.length === 0) return OUTDATED_ANCHOR_LABEL;
    const gone = anchor.parts.length - labels.length;
    return PARTS_LIST.format(
      gone === 0
        ? labels
        : [
            ...labels,
            gone === 1
              ? "a part no longer on the artifact"
              : `${String(gone)} parts no longer on the artifact`,
          ],
    );
  }
  return anchorLabel(anchor, choices);
}

function anchorLabel(anchor: CanvasCommentAnchor, choices: ReadonlyArray<AnchorChoice>): string {
  const mark = canvasMarkOfAnchor(anchor);
  if (mark !== undefined) {
    // A drawn mark is not a named part, so it reads as its block's.
    const block = choices.find((choice) => choice.id === `block:${mark.blockId}`);
    return block === undefined ? OUTDATED_ANCHOR_LABEL : canvasMarkLabel(mark.kind, block.label);
  }
  const match = choices.find((choice) => sameAnchor(choice.anchor, anchor));
  // A comment whose anchor left the document is shown, not dropped: the
  // conversation outlives the block it was about.
  return match?.label ?? OUTDATED_ANCHOR_LABEL;
}

function sameAnchor(left: CanvasCommentAnchor, right: CanvasCommentAnchor): boolean {
  if (left.kind !== right.kind) return false;
  if (String(left.blockId) !== String(right.blockId)) return false;
  if (left.kind === "node" && right.kind === "node") {
    return String(left.nodeId) === String(right.nodeId);
  }
  if (left.kind === "edge" && right.kind === "edge") {
    return String(left.edgeId) === String(right.edgeId);
  }
  if (left.kind === "row" && right.kind === "row") {
    return String(left.rowId) === String(right.rowId);
  }
  if (left.kind === "frame" && right.kind === "frame") {
    return String(left.frameId) === String(right.frameId);
  }
  return left.kind === "block" || left.kind === "region";
}

const OUTDATED_ANCHOR_LABEL = "No longer on the artifact";

/** How many comments a drawer opened on one part leaves out; nothing when it leaves out none. */
function heldBackLabel(count: number): string | undefined {
  if (count === 0) return undefined;
  return count === 1 ? "1 comment on another part" : `${String(count)} comments on other parts`;
}

/**
 * The line in place of an empty list, naming the part a drawer opened on one
 * part lists. The name stands last: a text is named by its opening words, which
 * may bring their own stop.
 */
function emptyLabel(filter: CommentFilter, part: string | undefined): string {
  const none = filter === "all" ? "No comments yet" : `No ${filter} comments`;
  if (part === undefined) return `${none}.`;
  return `${none} on ${part}${/[.!?…]$/u.test(part) ? "" : "."}`;
}

/** A choice's anchor when it is a named part another comment can stand beside. */
function partOf(anchor: CanvasCommentAnchor): CanvasCommentPartAnchor | undefined {
  return anchor.kind === "region" || anchor.kind === "stroke" || anchor.kind === "parts"
    ? undefined
    : anchor;
}
const DRAFT_MARK_CHOICE_ID = "draft-mark";

function authorLabel(item: Pick<CanvasCommentThread["comment"], "author" | "origin">): string {
  const who = item.author.kind === "agent" ? "Agent" : "You";
  switch (item.origin?.kind) {
    case "remote-device":
      return `${who} · paired device`;
    case "replica":
      // Written on another of this person's computers and taken in by sync.
      return `${who} · ${item.origin.computerName}`;
    default:
      return who;
  }
}

/** How long ago something was written, the whole date in its title. */
function WrittenAt(props: { readonly at: string }) {
  return (
    <time dateTime={props.at} title={absoluteTimeFormatter.format(new Date(props.at))}>
      {relativeTimeLabel(props.at)}
    </time>
  );
}

/** Who wrote a message and when, with what can be done to it at the line's end. */
function MessageHead(props: {
  readonly item: Pick<CanvasCommentThread["comment"], "author" | "origin">;
  readonly at: string;
  readonly children?: ReactNode;
}) {
  const Face = props.item.author.kind === "agent" ? Bot : User;
  return (
    <div className="canvas-comments__head">
      <span aria-hidden="true" className="canvas-comments__face">
        <Face size={16} />
      </span>
      <span className="canvas-comments__author">{authorLabel(props.item)}</span>
      <WrittenAt at={props.at} />
      {props.children === undefined ? null : (
        <span className="canvas-comments__tools">{props.children}</span>
      )}
    </div>
  );
}

/**
 * The conversation on a Canvas. Comments are journaled by the host and read
 * back at a sequence; every command names the sequence it saw, so a comment
 * that lands after someone else's is refused and the list reloads rather
 * than two people each believing they went first.
 */
export function CanvasCommentsPanel(props: CanvasCommentsPanelProps) {
  const [outcome, setOutcome] = useState<CanvasCommentsOutcome>();
  const [body, setBody] = useState("");
  const [replyBodies, setReplyBodies] = useState<ReadonlyMap<string, string>>(new Map());
  const [message, setMessage] = useState<string>();
  const [working, setWorking] = useState(false);
  const [deletingThread, setDeletingThread] = useState<CanvasCommentThread>();
  const choices = useMemo(() => canvasCommentAnchorChoices(props.definition), [props.definition]);
  // The part the person picked or opened the drawer on, and apart from it the
  // one that was only offered when the comment they are writing was begun.
  const [pickedId, setPickedId] = useState<string>();
  const [heldId, setHeldId] = useState<string>();
  const [openedAt, setOpenedAt] = useState(props.openings);
  // The further parts a new comment is also on, by choice id, in the order
  // they were added; the picked anchor stays the first part.
  const [alsoIds, setAlsoIds] = useState<ReadonlyArray<string>>([]);
  const [filter, setFilter] = useState<CommentFilter>("open");
  const focusedChoiceId =
    props.focusedBlockId === undefined
      ? undefined
      : props.focusedRowId !== undefined
        ? `row:${props.focusedBlockId}:${props.focusedRowId}`
        : props.focusedPart !== undefined
          ? `${props.focusedPart.kind}:${props.focusedBlockId}:${props.focusedPart.id}`
          : `block:${props.focusedBlockId}`;
  useEffect(() => {
    if (focusedChoiceId !== undefined) setPickedId(focusedChoiceId);
  }, [focusedChoiceId, props.openings]);
  // The box offers a part before the person picks one, and once a comment is
  // begun it holds on to that part as it does to a picked one. What the comment
  // is on then changes only by the person's own hand: when the part leaves the
  // artifact, the picker asks for another. Before that there is nothing to
  // lose, and the box offers the first part the artifact has.
  const offered = focusedChoiceId ?? choices[0]?.id;
  const begun = body !== "" || alsoIds.length > 0;
  if (openedAt !== props.openings) {
    setOpenedAt(props.openings);
    if (focusedChoiceId === undefined && !begun) setPickedId(undefined);
  }
  const anchorId = pickedId ?? heldId;
  if (!begun && heldId !== undefined) setHeldId(undefined);
  else if (begun && anchorId === undefined && offered !== undefined) setHeldId(offered);
  const onId = anchorId ?? offered;
  // A reader focused on a row or block that a later version removed has
  // nothing to add a comment to, and a comment on another part would be hidden
  // by the focused filter, so the composer is withheld until the reader shows
  // all comments or picks again.
  const focusLeftCanvas =
    focusedChoiceId !== undefined &&
    onId === focusedChoiceId &&
    !choices.some((choice) => choice.id === focusedChoiceId);
  // A drawn mark leads the picker while it waits for its comment. Its block
  // may have left the Canvas since it was made, and then there is no mark.
  const draftMark = props.draftMark;
  const draftBlock =
    draftMark === undefined
      ? undefined
      : choices.find((choice) => choice.id === `block:${draftMark.blockId}`);
  const draftBlockLabel = draftBlock?.label;
  const draftChoice = useMemo<AnchorChoice | undefined>(
    () =>
      draftMark === undefined || draftBlockLabel === undefined
        ? undefined
        : {
            id: DRAFT_MARK_CHOICE_ID,
            label: canvasMarkLabel(draftMark.kind, draftBlockLabel),
            anchor: decodeCanvasCommentAnchor(
              canvasAnchorInputOfMark(draftMark, globalThis.crypto.randomUUID()),
            ),
          },
    [draftMark, draftBlockLabel],
  );
  const selectedAnchor = draftChoice ?? choices.find((choice) => choice.id === onId);
  // A drawn mark stands alone: its area or line is drawn over one block.
  const firstPart = selectedAnchor === undefined ? undefined : partOf(selectedAnchor.anchor);
  const alsoChoices =
    draftChoice !== undefined
      ? []
      : alsoIds.flatMap((id) => {
          const choice = choices.find((candidate) => candidate.id === id);
          return choice === undefined || choice.id === selectedAnchor?.id ? [] : [choice];
        });
  const alsoParts = alsoChoices.flatMap((choice) => {
    const part = partOf(choice.anchor);
    return part === undefined ? [] : [part];
  });
  const newAnchor: CanvasCommentAnchor | undefined =
    selectedAnchor === undefined
      ? undefined
      : firstPart === undefined || alsoParts.length === 0
        ? selectedAnchor.anchor
        : { kind: "parts", blockId: firstPart.blockId, parts: [firstPart, ...alsoParts] };
  const { onThreadsChange } = props;

  const reload = useCallback(async () => {
    try {
      const next = await props.load(props.canvasId);
      setOutcome(next);
      onThreadsChange?.(next.kind === "ready" ? next.threads : []);
    } catch {
      setOutcome({
        kind: "unavailable",
        canvasId: props.canvasId,
        reason: "Comments could not be loaded from this computer.",
      });
    }
  }, [props.canvasId, props.load, onThreadsChange]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const dispatch = async (
    build: (expectedSequence: number) => CanvasCommentCommand,
    after: () => void,
  ) => {
    if (outcome?.kind !== "ready") return;
    setWorking(true);
    setMessage(undefined);
    try {
      const result = await props.send(build(outcome.sequence));
      if (result.kind === "accepted") {
        after();
      } else if (result.denialCode === "stale-version") {
        setMessage("Comments changed on this computer and were reloaded. Try again.");
      } else {
        setMessage(result.message);
      }
    } catch {
      setMessage("The comment could not reach this computer.");
    } finally {
      setWorking(false);
      await reload();
    }
  };

  const now = () => decodeUtcTimestamp(new Date().toISOString());

  // The turn goes first and the mark second: a comment is shown as sent only
  // once the thread has the message, and a refused send leaves it unmarked.
  // A comment whose turn the thread took but whose mark this computer did not
  // keep waits here, by the version the turn was made against, so trying
  // again marks it and never asks the agent a second time.
  const unmarked = useRef(new Map<string, number>());

  const sendToAgent = async (thread: CanvasCommentThread, anchorLabel: string) => {
    const send = props.onSendToAgent;
    if (send === undefined || outcome?.kind !== "ready") return;
    const commentId = String(thread.comment.commentId);
    let canvasSequence = unmarked.current.get(commentId);
    if (canvasSequence === undefined) {
      setWorking(true);
      setMessage(undefined);
      let sent: Awaited<ReturnType<typeof send>>;
      try {
        sent = await send(thread, anchorLabel);
      } catch {
        sent = { status: "refused", message: "The comment could not reach the thread." };
      }
      setWorking(false);
      if (sent.status === "refused") {
        setMessage(sent.message);
        return;
      }
      canvasSequence = sent.canvasSequence;
      unmarked.current.set(commentId, canvasSequence);
    }
    const madeAgainst = canvasSequence;
    await dispatch(
      (expectedSequence) => ({
        kind: "canvas-comment-send-to-agent",
        canvasId: props.canvasId,
        commentId: thread.comment.commentId,
        sentBy: props.author,
        canvasSequence: madeAgainst,
        expectedSequence,
        issuedAt: now(),
      }),
      () => {
        unmarked.current.delete(commentId);
      },
    );
  };

  // Every open comment the thread does not already hold goes in one turn,
  // then each is marked sent, one after another on the sequence the mark
  // before it returned. A retry after a mark failed partway sends only what
  // the earlier turn did not carry.
  const addressComments = async (threads: ReadonlyArray<CanvasCommentThread>) => {
    const send = props.onAddressComments;
    if (send === undefined || outcome?.kind !== "ready" || threads.length === 0) return;
    setWorking(true);
    setMessage(undefined);
    const fresh = threads.filter(
      (thread) => !unmarked.current.has(String(thread.comment.commentId)),
    );
    if (fresh.length > 0) {
      let sent: Awaited<ReturnType<typeof send>>;
      try {
        sent = await send(
          fresh.map((thread) => ({
            thread,
            anchorLabel: canvasCommentAnchorLabel(thread.comment.anchor, choices),
          })),
        );
      } catch {
        sent = { status: "refused", message: "The comments could not reach the thread." };
      }
      if (sent.status === "refused") {
        setWorking(false);
        setMessage(sent.message);
        return;
      }
      for (const thread of fresh) {
        unmarked.current.set(String(thread.comment.commentId), sent.canvasSequence);
      }
    }
    let expectedSequence = outcome.sequence;
    try {
      for (const thread of threads) {
        const commentId = String(thread.comment.commentId);
        const canvasSequence = unmarked.current.get(commentId);
        if (canvasSequence === undefined) continue;
        const result = await props.send({
          kind: "canvas-comment-send-to-agent",
          canvasId: props.canvasId,
          commentId: thread.comment.commentId,
          sentBy: props.author,
          canvasSequence,
          expectedSequence,
          issuedAt: now(),
        });
        if (result.kind !== "accepted") {
          setMessage(result.message);
          break;
        }
        unmarked.current.delete(commentId);
        expectedSequence = result.sequence;
      }
    } catch {
      setMessage("The comments could not reach this computer.");
    } finally {
      setWorking(false);
      await reload();
    }
  };

  // Opened on a part, the drawer is there to write in: the words go where the
  // caret is, so each opening puts it in the comment field once, as soon as
  // the field is drawn.
  const composeField = useRef<HTMLTextAreaElement>(null);
  const focusedOpening = useRef(0);
  useEffect(() => {
    const opening = props.openings ?? 0;
    if (focusedOpening.current === opening || composeField.current === null) return;
    focusedOpening.current = opening;
    if (props.focusedBlockId !== undefined) composeField.current.focus();
  });

  if (outcome === undefined) return null;
  if (outcome.kind === "unauthorized") return null;
  if (outcome.kind === "unavailable") {
    return (
      <section aria-label="Artifact comments" className="canvas-comments">
        <p className="canvas-comments__note">{outcome.reason}</p>
      </section>
    );
  }

  const focusedLabel = choices.find((choice) => choice.id === focusedChoiceId)?.label;
  const toAddress = outcome.threads.filter(
    (thread) =>
      thread.comment.resolvedAt === undefined &&
      canvasCommentAgentState(thread.comment, props.history ?? []).kind !== "sent",
  );
  const inFilter = outcome.threads.filter((thread) => {
    const resolved = thread.comment.resolvedAt !== undefined;
    return filter === "all" || resolved === (filter === "resolved");
  });
  const visible = inFilter.filter((thread) => {
    if (props.focusedBlockId === undefined) return true;
    // A comment on several parts is shown on each of them.
    return canvasCommentAnchorParts(thread.comment.anchor).some((anchor) => {
      if (String(anchor.blockId) !== props.focusedBlockId) return false;
      if (props.focusedRowId !== undefined) {
        return anchor.kind === "row" && String(anchor.rowId) === props.focusedRowId;
      }
      const part = props.focusedPart;
      if (part === undefined) return true;
      return part.kind === "node"
        ? anchor.kind === "node" && String(anchor.nodeId) === part.id
        : anchor.kind === "edge" && String(anchor.edgeId) === part.id;
    });
  });
  const focused = props.focusedBlockId !== undefined;
  // Each comment, or the line in their place, names the part the drawer was
  // opened on; the box may be on another by now. So this says only what is held
  // back, or that the part itself has gone.
  const heldBack = !focused
    ? undefined
    : focusedLabel === undefined
      ? "The part you opened is no longer on the artifact."
      : heldBackLabel(inFilter.length - visible.length);

  return (
    <section aria-label="Artifact comments" className="canvas-comments">
      <OctantToggleGroup<CommentFilter>
        aria-label="Show comments"
        className="canvas-comments__filters"
        onValueChange={(value) => {
          const selected = value[0];
          if (selected !== undefined) setFilter(selected);
        }}
        value={[filter]}
      >
        {FILTERS.map((option) => (
          <OctantToggleGroupItem key={option.id} value={option.id}>
            {option.label}
          </OctantToggleGroupItem>
        ))}
      </OctantToggleGroup>
      {props.onAddressComments === undefined || toAddress.length < 2 ? null : (
        <div className="canvas-comments__thread-actions">
          <OctantButton
            disabled={working}
            onClick={() => void addressComments(toAddress)}
            type="button"
            variant="ghost"
          >
            Ask agent to address comments
          </OctantButton>
        </div>
      )}
      {outcome.threads.length === 0 ? (
        <p className="canvas-comments__note">No comments yet.</p>
      ) : visible.length === 0 ? (
        <p className="canvas-comments__note">
          {emptyLabel(filter, focused ? (focusedLabel ?? "the part you opened") : undefined)}
        </p>
      ) : (
        <ul aria-label="Comment threads" className="canvas-comments__list">
          {visible.map((thread) => {
            const commentId = String(thread.comment.commentId);
            const resolved = thread.comment.resolvedAt !== undefined;
            const onLabel = canvasCommentAnchorLabel(thread.comment.anchor, choices);
            const agentState = canvasCommentAgentState(thread.comment, props.history ?? []);
            return (
              <li
                className="canvas-comments__thread"
                data-agent={agentState.kind}
                data-outdated={onLabel === OUTDATED_ANCHOR_LABEL ? "true" : "false"}
                data-resolved={resolved ? "true" : "false"}
                key={commentId}
              >
                <p className="canvas-comments__meta">
                  <span>{onLabel}</span>
                  {resolved ? <span>Resolved</span> : null}
                  {agentState.kind === "sent" ? <span>Sent to agent</span> : null}
                  {agentState.kind === "addressed" ? (
                    <>
                      <span>Addressed in v{agentState.sequence}</span>
                      {(() => {
                        const addressedEntry = (props.history ?? []).find(
                          (entry) => entry.sequence === agentState.sequence,
                        );
                        return props.onShowChange !== undefined && addressedEntry !== undefined ? (
                          <OctantButton
                            onClick={() => props.onShowChange?.(String(addressedEntry.versionId))}
                            size="sm"
                            type="button"
                            variant="ghost"
                          >
                            Show change
                          </OctantButton>
                        ) : null;
                      })()}
                    </>
                  ) : null}
                  {thread.comment.context !== undefined &&
                  props.onOpenInContext !== undefined &&
                  String(thread.comment.context.versionId) !== props.currentVersionId ? (
                    <OctantButton
                      onClick={() => {
                        const ctx = thread.comment.context;
                        if (ctx !== undefined) props.onOpenInContext?.(ctx);
                      }}
                      size="sm"
                      type="button"
                      variant="ghost"
                    >
                      Show version {String(thread.comment.context.sequence)}
                    </OctantButton>
                  ) : null}
                </p>
                <div className="canvas-comments__message">
                  <MessageHead at={thread.comment.createdAt} item={thread.comment}>
                    {resolved ? null : (
                      <OctantIconButton
                        disabled={working}
                        label="Resolve"
                        onClick={() =>
                          void dispatch(
                            (expectedSequence) => ({
                              kind: "canvas-comment-resolve",
                              canvasId: props.canvasId,
                              commentId: thread.comment.commentId,
                              resolvedBy: props.author,
                              expectedSequence,
                              issuedAt: now(),
                            }),
                            () => undefined,
                          )
                        }
                        size="icon-sm"
                      >
                        <Check aria-hidden="true" size={16} />
                      </OctantIconButton>
                    )}
                    <OctantIconButton
                      disabled={working}
                      label="Delete"
                      onClick={() => setDeletingThread(thread)}
                      size="icon-sm"
                    >
                      <Trash2 aria-hidden="true" size={16} />
                    </OctantIconButton>
                  </MessageHead>
                  <p className="canvas-comments__body">{thread.comment.body}</p>
                </div>
                {thread.replies.map((reply) => (
                  <div className="canvas-comments__message" key={String(reply.replyId)}>
                    <MessageHead at={reply.createdAt} item={reply} />
                    <p className="canvas-comments__body">{reply.body}</p>
                  </div>
                ))}
                <div className="canvas-comments__actions">
                  <OctantTextarea
                    aria-label={`Reply to comment on ${onLabel}`}
                    disabled={working}
                    maxLength={CANVAS_COMMENT_BODY_MAX_CHARS}
                    onChange={(event) =>
                      setReplyBodies((current) =>
                        new Map(current).set(commentId, event.target.value),
                      )
                    }
                    placeholder="Reply…"
                    rows={1}
                    value={replyBodies.get(commentId) ?? ""}
                  />
                  {/* Offered once there is something to send: at rest the field
                      alone says a reply is written there. */}
                  {(replyBodies.get(commentId) ?? "").trim() === "" ? null : (
                    <OctantButton
                      disabled={working}
                      onClick={() =>
                        void dispatch(
                          (expectedSequence) => ({
                            kind: "canvas-comment-reply",
                            canvasId: props.canvasId,
                            commentId: thread.comment.commentId,
                            replyId: decodeCanvasCommentReplyId(globalThis.crypto.randomUUID()),
                            author: props.author,
                            body: (replyBodies.get(commentId) ?? "").trim(),
                            expectedSequence,
                            issuedAt: now(),
                          }),
                          () =>
                            setReplyBodies((current) => {
                              const next = new Map(current);
                              next.delete(commentId);
                              return next;
                            }),
                        )
                      }
                      size="sm"
                      type="button"
                      variant="secondary"
                    >
                      Reply
                    </OctantButton>
                  )}
                </div>
                {/* A request already with the agent is not sent twice; once a
                    revision answered it, the thread can go again. */}
                {resolved ||
                props.onSendToAgent === undefined ||
                agentState.kind === "sent" ? null : (
                  <OctantButton
                    aria-label={`Send comment on ${onLabel} to the agent`}
                    className="canvas-comments__send"
                    disabled={working}
                    onClick={() => void sendToAgent(thread, onLabel)}
                    size="sm"
                    type="button"
                    variant="secondary"
                  >
                    Send to agent
                  </OctantButton>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {heldBack === undefined ? null : (
        <p className="canvas-comments__scope">
          <span>{heldBack}</span>
          {props.onShowAllBlocks === undefined ? null : (
            <OctantButton onClick={props.onShowAllBlocks} size="sm" type="button" variant="ghost">
              Show all
            </OctantButton>
          )}
        </p>
      )}
      {message === undefined ? null : (
        <OctantAlert className="canvas-comments__note" tone="warning">
          {message}
        </OctantAlert>
      )}
      {choices.length === 0 || (focusLeftCanvas && draftChoice === undefined) ? null : (
        <form
          className="canvas-comments__compose"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            const trimmed = body.trim();
            if (trimmed === "" || newAnchor === undefined) return;
            void dispatch(
              (expectedSequence) => ({
                kind: "canvas-comment-add",
                canvasId: props.canvasId,
                commentId: decodeCanvasCommentId(globalThis.crypto.randomUUID()),
                anchor: newAnchor,
                author: props.author,
                body: trimmed,
                ...(props.currentVersionId !== undefined && props.currentSequence !== undefined
                  ? {
                      context: {
                        versionId: props.currentVersionId as never,
                        sequence: props.currentSequence,
                      },
                    }
                  : {}),
                expectedSequence,
                issuedAt: now(),
              }),
              () => {
                setBody("");
                setAlsoIds([]);
                if (selectedAnchor?.id === DRAFT_MARK_CHOICE_ID) props.onDraftMarkDone?.();
              },
            );
          }}
        >
          {/* What the comment is on, as the box's first line: the part picked,
              then the further ones, then the picker that adds another. */}
          <div className="canvas-comments__targets">
            <span aria-hidden="true">On</span>
            <OctantSelectField
              aria-label="Comment anchor"
              disabled={working}
              onValueChange={(id) => {
                if (id === DRAFT_MARK_CHOICE_ID) return;
                setPickedId(id);
                if (draftChoice !== undefined) props.onDraftMarkDone?.();
              }}
              options={(draftChoice === undefined ? choices : [draftChoice, ...choices]).map(
                (choice) => ({ id: choice.id, label: choice.label }),
              )}
              placeholder="Choose a part"
              value={selectedAnchor?.id ?? ""}
              variant="bare"
            />
            {alsoChoices.length === 0 ? null : (
              <ul aria-label="Also on" className="canvas-comments__part-list">
                {alsoChoices.map((choice) => (
                  <li className="canvas-comments__part" key={choice.id}>
                    <span>{choice.label}</span>
                    <OctantIconButton
                      disabled={working}
                      label={`Remove ${choice.label}`}
                      onClick={() =>
                        setAlsoIds((current) => current.filter((id) => id !== choice.id))
                      }
                      size="icon-xs"
                    >
                      <X aria-hidden="true" size={12} />
                    </OctantIconButton>
                  </li>
                ))}
              </ul>
            )}
            {firstPart === undefined ||
            1 + alsoChoices.length >= CANVAS_COMMENT_MAX_PARTS ? null : (
              <OctantSelectField
                aria-label="Add a part"
                disabled={working}
                onValueChange={(id) => {
                  if (id === "") return;
                  setAlsoIds((current) => (current.includes(id) ? current : [...current, id]));
                }}
                options={choices
                  .filter(
                    (choice) =>
                      choice.id !== selectedAnchor?.id &&
                      !alsoChoices.some((also) => also.id === choice.id) &&
                      partOf(choice.anchor) !== undefined,
                  )
                  .map((choice) => ({ id: choice.id, label: choice.label }))}
                placeholder={alsoChoices.length === 0 ? "Add a part" : "Add"}
                triggerClassName="canvas-comments__add-part"
                value=""
                variant="bare"
              />
            )}
          </div>
          <OctantTextarea
            aria-label="New comment"
            disabled={working}
            maxLength={CANVAS_COMMENT_BODY_MAX_CHARS}
            onChange={(event) => setBody(event.target.value)}
            placeholder="Add a comment…"
            ref={composeField}
            rows={2}
            value={body}
          />
          <OctantButton
            className="canvas-comments__submit"
            disabled={working || body.trim() === "" || newAnchor === undefined}
            type="submit"
            variant="secondary"
          >
            Comment
          </OctantButton>
        </form>
      )}
      <OctantDialogPresence>
        {deletingThread !== undefined ? (
          <OctantConfirmDialog
            confirmLabel="Delete comment"
            destructive
            onCancel={() => setDeletingThread(undefined)}
            onConfirm={() => {
              const target = deletingThread;
              setDeletingThread(undefined);
              void dispatch(
                (expectedSequence) => ({
                  kind: "canvas-comment-delete",
                  canvasId: props.canvasId,
                  commentId: target.comment.commentId,
                  deletedBy: props.author,
                  expectedSequence,
                  issuedAt: now(),
                }),
                () => undefined,
              );
            }}
            title="Delete this comment?"
          >
            Deleting removes this comment thread and its replies from the artifact.
          </OctantConfirmDialog>
        ) : null}
      </OctantDialogPresence>
    </section>
  );
}
