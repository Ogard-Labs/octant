import { decodeCanvasBlock } from "@octant/contracts/canvas";
import { describe, expect, it } from "vitest";

import { chartExampleBlocks } from "./canvasChartExamples";
import { opsDashboardExampleBlocks } from "./canvasDashboardExamples";
import {
  appWindowPrototypeExampleBlock,
  launchDeckExampleBlock,
  onboardingFlowExampleBlock,
  searchSpecExampleBlock,
} from "./canvasDesignExamples";
import { launchGanttExample } from "./canvasLayoutExamples";
import { kyotoRouteMapExample } from "./canvasMapExamples";
import { mathExampleBlocks } from "./canvasMathExamples";
import { settingsScreenExampleBlock } from "./canvasMockupExamples";
import { canvasInlineRefusal, isCompactInlineChoice } from "./canvasPresentationPolicy";

const board = decodeCanvasBlock({
  blockId: "architecture",
  schemaVersion: 1,
  kind: "diagram",
  nodes: [
    { nodeId: "web", label: "Web" },
    { nodeId: "api", label: "API" },
  ],
  edges: [{ edgeId: "calls", source: "web", target: "api" }],
});

const table = decodeCanvasBlock({
  blockId: "owners",
  schemaVersion: 1,
  kind: "table",
  columns: [
    { id: "area", label: "Area", type: "text" },
    { id: "owner", label: "Owner", type: "text" },
  ],
  rows: [["Search", "Ana"]],
});

describe("canvasInlineRefusal", () => {
  it("admits every chart type, a dashboard, a table, and math in the thread", () => {
    expect(chartExampleBlocks().length).toBeGreaterThan(0);
    for (const chart of chartExampleBlocks()) expect(canvasInlineRefusal([chart])).toBeUndefined();
    expect(canvasInlineRefusal(opsDashboardExampleBlocks())).toBeUndefined();
    expect(canvasInlineRefusal([table])).toBeUndefined();
    expect(canvasInlineRefusal(mathExampleBlocks())).toBeUndefined();
  });

  it("admits a diagram board, which the thread draws without its editing runtime", () => {
    expect(canvasInlineRefusal([board])).toBeUndefined();
  });

  it("admits the agent's inline request for a design drawn as a document", () => {
    expect(canvasInlineRefusal([searchSpecExampleBlock()])).toBeUndefined();
  });

  it("admits a document-size design that runs script, which waits in the thread for Run", () => {
    const page = decodeCanvasBlock({
      ...searchSpecExampleBlock(),
      theme: "none",
      runsScript: true,
    });
    expect(canvasInlineRefusal([page])).toBeUndefined();
  });

  it("keeps a device-size design in the sidebar and tells the agent the thread shows a preview card", () => {
    for (const [design, size] of [
      [onboardingFlowExampleBlock(), "phone"],
      [launchDeckExampleBlock(), "slide"],
      [appWindowPrototypeExampleBlock(), "desktop"],
    ] as const) {
      const refusal = canvasInlineRefusal([design]);
      expect(refusal).toContain(`${size} design`);
      expect(refusal).toContain("preview card");
      expect(refusal).toContain("document-size design");
    }
  });

  it("admits a map, a read-only plan summary, and a compact choice block in the thread", () => {
    const plan = decodeCanvasBlock(launchGanttExample);
    const compactChoice = decodeCanvasBlock({
      blockId: "pick",
      schemaVersion: 27,
      kind: "choice",
      prompt: "Next step for the itinerary?",
      questions: [
        {
          id: "next-step",
          prompt: "Adjust the route",
          selection: "single",
          options: [
            { id: "tea", label: "Add a tea ceremony" },
            { id: "nara", label: "Swap Kinkaku-ji for Nara" },
            { id: "book", label: "Book the route", recommended: true },
          ],
        },
      ],
    });
    expect(canvasInlineRefusal([kyotoRouteMapExample(), plan, compactChoice])).toBeUndefined();
    expect(
      isCompactInlineChoice(compactChoice as Extract<typeof compactChoice, { kind: "choice" }>),
    ).toBe(true);
  });

  it("keeps a mockup in the sidebar, even beside blocks the thread could draw", () => {
    expect(canvasInlineRefusal([board, settingsScreenExampleBlock()])).toContain("mockup block");
  });

  it("keeps a sectioned or long choice decision form in the sidebar", () => {
    const makeQuestion = (id: string) => ({
      id,
      prompt: `Decision ${id}`,
      selection: "single" as const,
      options: [{ id: "yes", label: "Yes" }],
    });
    const sectioned = decodeCanvasBlock({
      blockId: "form-sectioned",
      schemaVersion: 29,
      kind: "choice",
      prompt: "Release checklist",
      questions: [makeQuestion("q1")],
      sections: [{ id: "s1", title: "Scope", questionIds: ["q1"] }],
    });
    const fiveQuestions = decodeCanvasBlock({
      blockId: "form-long",
      schemaVersion: 27,
      kind: "choice",
      prompt: "Five decisions",
      questions: ["q1", "q2", "q3", "q4", "q5"].map(makeQuestion),
    });
    expect(canvasInlineRefusal([table, sectioned])).toContain("choice block");
    expect(canvasInlineRefusal([table, fiveQuestions])).toContain("choice block");
  });
});
