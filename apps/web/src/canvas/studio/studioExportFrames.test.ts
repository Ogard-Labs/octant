import { describe, expect, it } from "vitest";
import {
  CANVAS_SCHEMA_VERSION,
  decodeCanvasDefinition,
  type CanvasDefinition,
} from "@octant/contracts/canvas";
import { folderlessProvenance } from "../test-fixtures";
import { studioExportFrames } from "./studioExportFrames";

function canvas(frameCount: number, extra: Record<string, unknown> = {}): CanvasDefinition {
  return decodeCanvasDefinition({
    schemaVersion: CANVAS_SCHEMA_VERSION,
    title: "Launch",
    provenance: { ...folderlessProvenance, mode: "work" },
    sourceManifest: [],
    blocks: [
      {
        schemaVersion: CANVAS_SCHEMA_VERSION,
        blockId: "site",
        kind: "design",
        title: "Site",
        size: "phone",
        frames: Array.from({ length: frameCount }, (_, index) => ({
          frameId: `f${String(index + 1)}`,
          title: `Screen ${String(index + 1)}`,
          html: "<main></main>",
        })),
        ...extra,
      },
    ],
  });
}

describe("the frames Studio hands to Export", () => {
  it("keeps the design's order and names the frames it exports", () => {
    expect(studioExportFrames(canvas(3), { blockId: "site", frameIds: ["f3", "f1"] })).toEqual({
      blockId: "site",
      frameIds: ["f1", "f3"],
      label: "Screen 1 and Screen 3 from Site",
    });
    expect(studioExportFrames(canvas(3), { blockId: "site", frameIds: ["f2"] })?.label).toBe(
      "Screen 2 from Site",
    );
  });

  it("counts the frames past four rather than listing them", () => {
    const chosen = studioExportFrames(canvas(7), {
      blockId: "site",
      frameIds: ["f1", "f2", "f3", "f4", "f5", "f6", "f7"],
    });
    expect(chosen?.label).toBe("Screen 1, Screen 2, Screen 3 and 4 more frames from Site");
    expect(chosen?.frameIds).toHaveLength(7);
  });

  it("chooses nothing of a running design, another block, or frames it does not hold", () => {
    expect(
      studioExportFrames(canvas(2, { runsScript: true }), { blockId: "site", frameIds: ["f1"] }),
    ).toBeUndefined();
    expect(studioExportFrames(canvas(2), { blockId: "other", frameIds: ["f1"] })).toBeUndefined();
    expect(studioExportFrames(canvas(2), { blockId: "site", frameIds: ["gone"] })).toBeUndefined();
  });
});
