import type { CanvasBlockId } from "@octant/contracts/canvas";
import { createContext } from "react";
import type { CanvasCommentAgentSendResult } from "../canvasCommentAgentTurn";

/**
 * What a person selected in a Canvas and asks the agent about: a passage of a
 * document's text, a range of a sheet's cells, or one of a deck's slides. Each
 * names the block it is in, which the turn points the agent at.
 */
export type CanvasSelectionPart =
  | { readonly kind: "text"; readonly blockId: CanvasBlockId; readonly quote: string }
  | {
      readonly kind: "cells";
      readonly blockId: CanvasBlockId;
      readonly sheet: string;
      readonly range: string;
      /** The active cell's formula, when it holds one. */
      readonly formula?: string;
    }
  | {
      readonly kind: "slide";
      /** The deck's block. */
      readonly blockId: CanvasBlockId;
      /** The block the slide shows. */
      readonly slideBlockId: CanvasBlockId;
      readonly position: number;
      readonly title: string;
    };

/**
 * One quick action on a selection. `request` is sent as it stands; `draft`
 * starts the free prompt instead, for an action that needs a word more from
 * the person, such as the language to translate into.
 */
export type CanvasSelectionAction =
  | { readonly id: string; readonly label: string; readonly request: string }
  | { readonly id: string; readonly label: string; readonly draft: string };

/** The most characters of a selected passage a request quotes. */
export const CANVAS_SELECTION_QUOTE_MAX = 2_000;
/** The most characters a person's own request about a selection carries. */
export const CANVAS_SELECTION_REQUEST_MAX = 2_000;

const TEXT_ACTIONS: ReadonlyArray<CanvasSelectionAction> = [
  { id: "rewrite", label: "Rewrite", request: "Rewrite this passage, keeping what it says." },
  { id: "shorten", label: "Shorten", request: "Shorten this passage, keeping what it says." },
  { id: "expand", label: "Expand", request: "Expand this passage with more detail." },
  { id: "translate", label: "Translate…", draft: "Translate this passage into " },
];

/** The quick actions a selection offers, before the free prompt. */
export function canvasSelectionActions(
  part: CanvasSelectionPart,
): ReadonlyArray<CanvasSelectionAction> {
  switch (part.kind) {
    case "text":
      return TEXT_ACTIONS;
    case "cells":
      return [
        ...(part.formula === undefined
          ? []
          : [
              {
                id: "explain-formula",
                label: "Explain this formula",
                request:
                  "Explain in plain words what the active cell's formula works out. Answer in the thread and change nothing.",
              },
            ]),
        {
          id: "chart-range",
          label: "Chart this range",
          request: "Add a chart of this range right after the sheet, drawn from the sheet.",
        },
      ];
    case "slide":
      return [
        {
          id: "rewrite-slide",
          label: "Rewrite this slide",
          request: "Rewrite this slide's text, keeping its point.",
        },
        {
          id: "visualize-point",
          label: "Visualize this point",
          request: "Show this slide's point as a chart or a diagram on the same slide.",
        },
      ];
  }
}

/** How a selection is named on its bar and in the turn. */
export function canvasSelectionLabel(part: CanvasSelectionPart): string {
  switch (part.kind) {
    case "text":
      return "the selected text";
    case "cells":
      return `cells ${part.range}`;
    case "slide":
      return `slide ${String(part.position)}`;
  }
}

function quoted(text: string): string {
  const bounded =
    text.length > CANVAS_SELECTION_QUOTE_MAX
      ? `${text.slice(0, CANVAS_SELECTION_QUOTE_MAX)}…`
      : text;
  return bounded
    .split("\n")
    .map((line) => `> ${line}`)
    .join("\n");
}

/**
 * The turn a request about a selection becomes: what the selection is, where
 * it stands in the Canvas, and the request, with the same rule every comment
 * sent to the agent carries, so the rest of the Canvas stays as it is.
 */
export function canvasSelectionAskPrompt(input: {
  readonly title: string;
  readonly canvasId: string;
  readonly sequence: number;
  readonly part: CanvasSelectionPart;
  readonly request: string;
}): string {
  const { part } = input;
  const where =
    part.kind === "text"
      ? `this passage of block ${String(part.blockId)}:\n${quoted(part.quote)}`
      : part.kind === "cells"
        ? `cells ${part.range} of the sheet "${part.sheet}" in block ${String(part.blockId)}.${
            part.formula === undefined ? "" : ` The active cell holds ${part.formula}`
          }`
        : `slide ${String(part.position)}, "${part.title}", of the deck in block ${String(part.blockId)}, which shows block ${String(part.slideBlockId)}.`;
  return [
    `In the artifact "${input.title}" (canvasId ${input.canvasId}, version ${String(input.sequence)}), about ${where}`,
    `Request: ${input.request.trim().slice(0, CANVAS_SELECTION_REQUEST_MAX)}`,
    "Read the artifact with the octant_canvas tool first. If the request asks for a change, change only what it is about and keep every other block identical, including block ids and order. If it asks a question, answer in the thread and change nothing.",
  ].join("\n");
}

/**
 * Sends a request about a selection to the agent of the Canvas's own thread
 * as its next turn. A Canvas tab that can send one lends it to the editors
 * inside; anywhere else (an older version, a share, an export) there is none,
 * and no selection offers to ask.
 */
export type CanvasSelectionAsk = (
  part: CanvasSelectionPart,
  request: string,
  /**
   * The same for every press that asks the same thing about the same
   * selection until one is sent, so a retry is answered with the turn the
   * first press queued rather than queueing a second.
   */
  attemptKey: string,
) => Promise<CanvasCommentAgentSendResult>;

export const CanvasSelectionAskContext = createContext<CanvasSelectionAsk | undefined>(undefined);

/**
 * The key each ask about a selection keeps until it is sent. The Canvas tab
 * holds them rather than the bar, so a retry after the bar was drawn again
 * (the selection moved and came back, or a slide's row closed and opened)
 * still reaches the turn the first press queued.
 */
export interface CanvasSelectionAttempts {
  /** The key this ask already holds, or a new one it holds from now on. */
  readonly keyFor: (part: CanvasSelectionPart, request: string) => string;
  /** The ask was sent, so its next press is a send of its own. */
  readonly sent: (part: CanvasSelectionPart, request: string, key: string) => void;
}

const MAX_HELD_SELECTION_ATTEMPTS = 32;

export function createCanvasSelectionAttempts(
  newKey: () => string = () => globalThis.crypto.randomUUID(),
): CanvasSelectionAttempts {
  const held = new Map<string, string>();
  const askOf = (part: CanvasSelectionPart, request: string) => JSON.stringify([part, request]);
  return {
    keyFor: (part, request) => {
      const ask = askOf(part, request);
      const kept = held.get(ask);
      if (kept !== undefined) return kept;
      const key = newKey();
      held.set(ask, key);
      if (held.size > MAX_HELD_SELECTION_ATTEMPTS) {
        const oldest = held.keys().next().value;
        if (oldest !== undefined) held.delete(oldest);
      }
      return key;
    },
    sent: (part, request, key) => {
      const ask = askOf(part, request);
      if (held.get(ask) === key) held.delete(ask);
    },
  };
}

/** The tab's keys for its asks; a bar outside a tab keeps its own. */
export const CanvasSelectionAttemptsContext = createContext<CanvasSelectionAttempts | undefined>(
  undefined,
);

/**
 * How many versions made elsewhere, by the agent or another window, or
 * accepted from the agent's suggestion, the Canvas tab has followed. A
 * selection held before the latest of them may no longer say what the Canvas
 * shows, so it is not sent.
 */
export const CanvasSelectionShownContext = createContext(0);

export const CANVAS_SELECTION_STALE_MESSAGE =
  "The artifact changed since you selected this. Select it again to ask.";
