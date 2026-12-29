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
    expect(
      library.entries.filter((entry) => entry.preview?.format === "svg").map((entry) => entry.kind),
    ).toEqual(["dashboard", "table"]);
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
  it("opens an earlier sample from the filtered library without changing the current revision", async () => {
    const transport = createMobileMockScenario("full").transports[0]!;
    const list = await listMobileArtifactLibrary(transport, { tab: "by-tag", tag: "Launch" });
    expect(list.tags).toMatchObject([{ name: "Launch", artifactCount: 2 }]);
    expect(list.entries.map((item) => item.title)).toEqual(["Service health", "Launch checklist"]);
    const dashboard = list.entries[0]!;
    const history = await loadMobileCanvasHistory(transport, dashboard.canvasId);
    if (history.kind !== "ready") throw new Error("Missing sample history");
    const earlier = history.history.entries.find((entry) => entry.sequence === 1)!;
    expect(await loadMobileCanvas(transport, dashboard.canvasId, earlier.versionId)).toMatchObject({
      kind: "ready",
      version: { sequence: 1, definition: { title: "Service health draft" } },
    });
    expect(await loadMobileCanvas(transport, dashboard.canvasId)).toMatchObject({
      kind: "ready",
      version: { sequence: 2, definition: { title: "Service health" } },
    });
  });

  it("distinguishes tables from project folders", () => {
    for (const kind of ["table", "spreadsheet"] as const) {
      expect(artifactCaption({ kind, title: "Budget" }).icon).toBe("grid");
    }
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

  it("decodes preview text once, preserving literal entity names in titles and captions", () => {
    const caption = artifactCaption({
      title: "How &lt; works",
      kind: "document",
      preview: {
        format: "svg",
        markup:
          "<svg><text>How &amp;lt; works</text>" +
          "<text>&lt; &amp; &gt; &quot; &apos; · &amp;lt; &amp;gt; &amp;quot; &amp;apos; &amp;amp;</text></svg>",
      },
    });
    expect(caption.detail).toBe(`Document · < & > " ' · &lt; &gt; &quot; &apos; &amp;`);
  });
});
