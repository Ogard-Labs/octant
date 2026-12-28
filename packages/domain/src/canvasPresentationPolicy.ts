import type { CanvasDefinition, CanvasPresentation } from "@octant/contracts/canvas";

type CanvasBlock = CanvasDefinition["blocks"][number];
type CanvasChoiceBlock = Extract<CanvasBlock, { readonly kind: "choice" }>;

/**
 * Bounds for a compact `choice` block rendered inline inside the thread.
 * Matches the inline `ask-user` four-question cap; longer or sectioned decision
 * forms stay in the sidebar so the conversation stays scannable.
 */
export const CANVAS_INLINE_CHOICE_MAX_QUESTIONS = 4;
export const CANVAS_INLINE_CHOICE_MAX_OPTIONS = 8;

/**
 * Whether a choice block is compact enough to render interactively inline in
 * the conversation: up to four questions, no sections, and bounded options per
 * question. Longer decision forms stay in the sidebar.
 */
export function isCompactInlineChoice(
  block: Pick<CanvasChoiceBlock, "questions" | "sections">,
): boolean {
  if (block.sections !== undefined && block.sections.length > 0) return false;
  if (block.questions.length === 0 || block.questions.length > CANVAS_INLINE_CHOICE_MAX_QUESTIONS) {
    return false;
  }
  return block.questions.every(
    (question) => question.options.length <= CANVAS_INLINE_CHOICE_MAX_OPTIONS,
  );
}

/**
 * Blocks a person works in rather than looks at. A mockup's variants ask for
 * the room and controls only the sidebar gives them, so the thread shows a
 * Canvas holding one as a preview card that opens there. A diagram board is
 * drawn inline without its layout runtime (pan/zoom only), a plan is drawn
 * inline read-only (status changes and Start stay in the sidebar), and a
 * compact choice answers inline while long decision forms stay in the sidebar.
 */
const SIDEBAR_ONLY_BLOCK_KINDS: ReadonlySet<CanvasBlock["kind"]> = new Set(["mockup"]);

/**
 * Why this block keeps the agent's Canvas out of the thread, or `undefined`
 * when it is drawn there. A design is judged by size (only `document` renders
 * inline), and a choice is judged by compactness (four or fewer questions with
 * no sections render inline; full decision forms stay in the sidebar).
 */
function sidebarOnlyReason(block: CanvasBlock): string | undefined {
  if (block.kind === "design") {
    return block.size === "document"
      ? undefined
      : `A ${block.size} design is reviewed in the sidebar, so the thread shows this artifact as a preview card that opens there; only a document-size design is drawn in the thread.`;
  }
  if (block.kind === "choice") {
    return isCompactInlineChoice(block)
      ? undefined
      : `A multi-section or long choice block is worked on in the sidebar, so the thread shows this artifact as a preview card that opens there; keep inline choices to ${String(CANVAS_INLINE_CHOICE_MAX_QUESTIONS)} or fewer questions with no sections.`;
  }
  return SIDEBAR_ONLY_BLOCK_KINDS.has(block.kind)
    ? `A ${block.kind} block is worked on in the sidebar, so the thread shows this artifact as a preview card that opens there.`
    : undefined;
}

/**
 * Why the agent's request to draw a Canvas inside the thread is refused, or
 * `undefined` when it is admitted. Reading blocks, charts, maps, dashboards,
 * tables, math, diagrams, read-only plans, compact choices, and document-size
 * designs are admitted at any length the definition schema's ordinary block
 * budget allows; the thread shows a long one as a faded teaser the person can
 * expand in place. The reason is written for the agent that asked, so it can
 * choose differently.
 */
export function canvasInlineRefusal(blocks: CanvasDefinition["blocks"]): string | undefined {
  for (const block of blocks) {
    const reason = sidebarOnlyReason(block);
    if (reason !== undefined) return reason;
  }
  return undefined;
}

/**
 * Where the thread shows this Canvas now. A Canvas asked for inline that holds
 * a sidebar-only block (from the start, after a later revision, or after a
 * person's own edit) is a sidebar Canvas; its definition keeps the inline
 * request, which the thread reads to show it as a preview card.
 */
export function effectiveCanvasPresentation(definition: CanvasDefinition): CanvasPresentation {
  if (definition.presentation !== "inline") return "sidebar";
  return canvasInlineRefusal(definition.blocks) === undefined ? "inline" : "sidebar";
}
