import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import {
  decodeHomeCustomWidget,
  decodeHomeCustomWidgets,
  HOME_WIDGET_READ_DESCRIPTIONS,
} from "./homeWidgets";
import { HomeCardCustomization } from "./shell";
import { STRICT_DECODE_OPTIONS } from "./schemaPrimitives";

const CANVAS_ID = "11111111-1111-4111-8111-111111111111";

const decodeHomeCards = Schema.decodeUnknownSync(HomeCardCustomization, STRICT_DECODE_OPTIONS);

describe("Home personal widgets contract", () => {
  it("describes Pinned threads across all thread kinds", () => {
    expect(HOME_WIDGET_READ_DESCRIPTIONS["pinned-threads"].summary).toBe(
      "Active threads pinned to the sidebar",
    );
  });
  it("decodes custom read and pinned Canvas block widgets cleanly", () => {
    const readWidget = decodeHomeCustomWidget({
      id: "custom:my-prs",
      kind: "read",
      title: "Team pull requests",
      icon: "pull-request",
      read: "pull-requests",
      sizes: ["wide", "large"],
      defaultSize: "wide",
    });
    expect(readWidget).toEqual({
      id: "custom:my-prs",
      kind: "read",
      title: "Team pull requests",
      icon: "pull-request",
      read: "pull-requests",
      sizes: ["wide", "large"],
      defaultSize: "wide",
    });

    const canvasWidget = decodeHomeCustomWidget({
      id: "custom:chart-1",
      kind: "canvas-block",
      title: "Latency trend",
      canvasId: CANVAS_ID,
      blockId: "latency-chart",
      sourceLabel: "Q4 Report",
      icon: "chart",
      sizes: ["wide", "large"],
      defaultSize: "wide",
    });
    expect(canvasWidget).toEqual({
      id: "custom:chart-1",
      kind: "canvas-block",
      title: "Latency trend",
      canvasId: CANVAS_ID,
      blockId: "latency-chart",
      sourceLabel: "Q4 Report",
      icon: "chart",
      sizes: ["wide", "large"],
      defaultSize: "wide",
    });
  });

  it("decodes older homeCards payloads without customWidgets unchanged", () => {
    const decoded = decodeHomeCards({
      order: [],
      visibility: [],
      board: [{ id: "working-now", size: "small" }],
    });
    expect(decoded.customWidgets).toBeUndefined();
    expect(decoded.board).toEqual([{ id: "working-now", size: "small" }]);
  });

  it("rejects unknown reads, disallowed sizes, excess fields, and duplicates while allowing more than 32 saved widgets", () => {
    // Unknown read
    expect(() =>
      decodeHomeCustomWidget({
        id: "custom:bad-read",
        kind: "read",
        title: "Unknown",
        icon: "list",
        read: "arbitrary-url",
        sizes: ["wide"],
        defaultSize: "wide",
      }),
    ).toThrow();

    // Disallowed size for read (pull-requests only admits wide and large)
    expect(() =>
      decodeHomeCustomWidget({
        id: "custom:bad-size",
        kind: "read",
        title: "Small PRs",
        icon: "pull-request",
        read: "pull-requests",
        sizes: ["small", "wide"],
        defaultSize: "small",
      }),
    ).toThrow();

    // defaultSize outside sizes
    expect(() =>
      decodeHomeCustomWidget({
        id: "custom:bad-default",
        kind: "canvas-block",
        title: "Chart",
        canvasId: CANVAS_ID,
        blockId: "chart-1",
        sizes: ["wide"],
        defaultSize: "large",
      }),
    ).toThrow();

    // Excess property (script/url/html rejected fail-closed)
    expect(() =>
      decodeHomeCustomWidget({
        id: "custom:unsafe",
        kind: "read",
        title: "Scripted",
        icon: "list",
        read: "recent-threads",
        sizes: ["small"],
        defaultSize: "small",
        script: "alert(1)",
      }),
    ).toThrow();

    // Missing custom: prefix
    expect(() =>
      decodeHomeCustomWidget({
        id: "recent-work",
        kind: "read",
        title: "Shadow Octant",
        icon: "history",
        read: "recent-threads",
        sizes: ["small"],
        defaultSize: "small",
      }),
    ).toThrow();

    // Duplicate canvasId + blockId
    expect(() =>
      decodeHomeCustomWidgets([
        {
          id: "custom:pin-1",
          kind: "canvas-block",
          title: "Metric A",
          canvasId: CANVAS_ID,
          blockId: "metric-1",
          sizes: ["small"],
          defaultSize: "small",
        },
        {
          id: "custom:pin-2",
          kind: "canvas-block",
          title: "Metric A copy",
          canvasId: CANVAS_ID,
          blockId: "metric-1",
          sizes: ["small"],
          defaultSize: "small",
        },
      ]),
    ).toThrow();

    // Saving more than 32 personal widgets in Yours is allowed without requiring deletion.
    const many = Array.from({ length: 40 }, (_, index) => ({
      id: `custom:w-${String(index)}`,
      kind: "read" as const,
      title: `Widget ${String(index)}`,
      icon: "list" as const,
      read: "recent-threads" as const,
      sizes: ["small" as const],
      defaultSize: "small" as const,
    }));
    expect(decodeHomeCustomWidgets(many)).toHaveLength(40);
  });
});
