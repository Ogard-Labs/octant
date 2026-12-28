import type { CanvasThreadReferenceCard } from "@octant/contracts/canvas-cards";
import { describe, expect, it } from "vitest";
import { placeByTurn, placeThreadCanvases, threadTurnSpans } from "./threadCanvasPlacement";

interface Row {
  readonly key: string;
  readonly at?: string;
}

function card(
  canvasId: string,
  fields: Partial<
    Pick<CanvasThreadReferenceCard, "presentation" | "canvasCreatedAt" | "visualTurnId">
  >,
): CanvasThreadReferenceCard {
  return { canvasId, ...fields } as unknown as CanvasThreadReferenceCard;
}

// Two turns: the person's message, then the agent's reply rows.
const rows: ReadonlyArray<Row> = [
  { key: "ask-1", at: "2026-10-06T09:00:00.000Z" },
  { key: "reply-1a" },
  { key: "reply-1b" },
  { key: "ask-2", at: "2026-10-06T09:10:00.000Z" },
  { key: "reply-2" },
];
const turns = threadTurnSpans(
  rows,
  (row) => row.key,
  (row) => row.at,
);

describe("placing Canvases in a transcript", () => {
  it("draws a Canvas after the last row of the turn that wrote it", () => {
    const placement = placeThreadCanvases(turns, [
      card("first", {
        presentation: "inline",
        canvasCreatedAt: "2026-10-06T09:02:00.000Z" as never,
      }),
      card("second", {
        presentation: "inline",
        canvasCreatedAt: "2026-10-06T09:11:00.000Z" as never,
      }),
    ]);

    expect(placement.byRow.get("reply-1b")?.map((entry) => String(entry.canvasId))).toEqual([
      "first",
    ]);
    expect(placement.byRow.get("reply-2")?.map((entry) => String(entry.canvasId))).toEqual([
      "second",
    ]);
    expect([...placement.placed]).toEqual(["first", "second"]);
  });

  it("places a sidebar Canvas as well, and leaves one it cannot date to the card list", () => {
    const placement = placeThreadCanvases(turns, [
      card("sidebar", {
        presentation: "sidebar",
        canvasCreatedAt: "2026-10-06T09:02:00.000Z" as never,
      }),
      // An older host sends no creation time; the Canvas is still shown, as a card.
      card("undated", { presentation: "inline" }),
      // Written before any turn the transcript has loaded.
      card("early", {
        presentation: "inline",
        canvasCreatedAt: "2026-10-06T08:00:00.000Z" as never,
      }),
    ]);

    expect(placement.byRow.get("reply-1b")?.map((entry) => String(entry.canvasId))).toEqual([
      "sidebar",
    ]);
    expect([...placement.placed]).toEqual(["sidebar"]);
  });
});

describe("placing Canvases above the reply", () => {
  // The first turn ends on a files row after its reply; the second turn has
  // no reply yet.
  const replyRows: ReadonlyArray<Row & { readonly reply?: true }> = [
    { key: "ask-1", at: "2026-10-06T09:00:00.000Z" },
    { key: "reply-1a", reply: true },
    { key: "reply-1b", reply: true },
    { key: "files-1" },
    { key: "ask-2", at: "2026-10-06T09:10:00.000Z" },
    { key: "approval-2" },
  ];
  const replyTurns = threadTurnSpans(
    replyRows,
    (row) => row.key,
    (row) => row.at,
    (row) => row.reply === true,
  );

  it("places delayed visuals on their recorded operations and leaves rewound visuals in Artifacts", () => {
    const spans = threadTurnSpans(
      replyRows,
      (row) => row.key,
      (row) => row.at,
      (row) => row.reply === true,
      (row) => `operation-${row.key}`,
    );
    const at = "2026-10-06T09:12:00.000Z" as never;
    const cards = [
      card("first", { canvasCreatedAt: at, visualTurnId: "operation-ask-1" }),
      card("second", { canvasCreatedAt: at, visualTurnId: "operation-ask-2" }),
      card("unknown", { canvasCreatedAt: at, visualTurnId: null }),
    ];
    const placement = placeThreadCanvases(spans, cards);
    expect(placement.beforeReply.get("reply-1b")).toEqual([cards[0]]);
    expect(placement.byRow.get("approval-2")).toEqual([cards[1]]);
    expect([...placement.placed]).toEqual(["first", "second"]);
    const rewound = placeThreadCanvases(spans.slice(0, 1), cards);
    expect([...rewound.placed]).toEqual(["first"]);
    expect(rewound.beforeReply.get("reply-1b")).toEqual([cards[0]]);
  });

  it("draws a turn's Canvas above its last reply, even when rows follow the reply", () => {
    const placement = placeThreadCanvases(replyTurns, [
      card("summary", {
        presentation: "inline",
        canvasCreatedAt: "2026-10-06T09:02:00.000Z" as never,
      }),
    ]);

    expect(placement.beforeReply.get("reply-1b")?.map((entry) => String(entry.canvasId))).toEqual([
      "summary",
    ]);
    expect(placement.byRow.size).toBe(0);
    expect([...placement.placed]).toEqual(["summary"]);
  });

  it("draws it above the reply when one row both opens the turn and holds its reply", () => {
    const folderlessTurns = threadTurnSpans(
      [{ key: "turn-1", at: "2026-10-06T09:00:00.000Z" }],
      (row) => row.key,
      (row) => row.at,
      () => true,
    );
    const placement = placeThreadCanvases(folderlessTurns, [
      card("summary", {
        presentation: "inline",
        canvasCreatedAt: "2026-10-06T09:01:00.000Z" as never,
      }),
    ]);

    expect(placement.beforeReply.get("turn-1")?.map((entry) => String(entry.canvasId))).toEqual([
      "summary",
    ]);
  });

  it("keeps a turn's Canvas after its last row while the turn has no reply", () => {
    const placement = placeThreadCanvases(replyTurns, [
      card("early", {
        presentation: "inline",
        canvasCreatedAt: "2026-10-06T09:11:00.000Z" as never,
      }),
    ]);

    expect(placement.byRow.get("approval-2")?.map((entry) => String(entry.canvasId))).toEqual([
      "early",
    ]);
    expect(placement.beforeReply.size).toBe(0);
  });
});

describe("placing anything a turn made in a transcript", () => {
  it("puts each item after the turn that made it and leaves earlier or undated ones for the list", () => {
    const items = [
      { id: "before", at: "2026-10-06T08:59:00.000Z" },
      { id: "second", at: "2026-10-06T09:12:00.000Z" },
      { id: "first", at: "2026-10-06T09:05:00.000Z" },
      { id: "undated" },
    ];
    const placement = placeByTurn(
      turns,
      items,
      (item) => item.at,
      (item) => item.id,
    );
    expect(placement.byRow.get("reply-1b")?.map((item) => item.id)).toEqual(["first"]);
    expect(placement.byRow.get("reply-2")?.map((item) => item.id)).toEqual(["second"]);
    expect([...placement.placed].sort()).toEqual(["first", "second"]);
  });
});
