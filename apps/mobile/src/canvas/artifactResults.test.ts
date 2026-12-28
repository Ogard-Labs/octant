import { describe, expect, it } from "vitest";
import {
  listMobileArtifactLibrary,
  loadMobileCanvas,
  loadMobileCanvasHistory,
} from "@octant/client-runtime";
import { createMobileMockScenario } from "../dev/mobileMockScenario";
import { artifactCaption, artifactCount } from "./artifactResults";

describe("phone artifact discovery", () => {
  it("can open each result on the computer selected by the person and narrow the listing on the host", async () => {
    const transport = createMobileMockScenario("full").transports[0]!;
    const library = await listMobileArtifactLibrary(transport);
    expect(library.entries).toHaveLength(4);
    for (const entry of library.entries) {
      const result = await loadMobileCanvas(transport, entry.canvasId);
      expect(result).toMatchObject({
        kind: "ready",
        version: { canvasId: entry.canvasId, definition: { title: entry.title } },
      });
      expect(await loadMobileCanvasHistory(transport, entry.canvasId)).toMatchObject({
        kind: "ready",
        history: { canvasId: entry.canvasId },
      });
    }
    const subset = await listMobileArtifactLibrary(transport, { tab: "all", query: "Kyoto" });
    expect(subset.entries.map((entry) => entry.title)).toEqual(["A day in Kyoto"]);
    expect(
      (await listMobileArtifactLibrary(transport, { tab: "all", source: "image" })).entries,
    ).toEqual([]);
    expect(
      artifactCount({ ...library, matchCount: 132, truncated: true, videoMatchCount: 3 }),
    ).toEqual({ shown: 4, total: 135, limited: true });
  });
  it("uses a plain preview caption without duplicating the title or loading markup", () => {
    expect(
      artifactCaption({
        title: "Timing",
        kind: "chart",
        projectName: "Planner",
        preview: {
          format: "svg",
          markup: "<svg><text>Timing</text><text>Mon &amp; Tue</text></svg>",
        },
      }),
    ).toEqual({ icon: "bar-chart-outline", detail: "Chart · Planner · Mon & Tue" });
  });
});
