import { describe, expect, it } from "vitest";
import { decodeCanvasBlock, type CanvasChartBlock } from "@octant/contracts/canvas";
import { planMixStoryExample } from "./canvasChartExamples";
import {
  canvasChartStoryState,
  canvasChartStoryStateReading,
  canvasChartStoryStates,
} from "./canvasChartStory";

function chart(value: unknown): CanvasChartBlock {
  const block = decodeCanvasBlock(value);
  if (block.kind !== "chart") throw new Error("Expected a chart.");
  return block;
}

describe("a chart's data story", () => {
  const block = chart(planMixStoryExample);

  it("draws one state per step, in the order the story lists them", () => {
    const states = canvasChartStoryStates(block);
    expect(states.map((state) => [state.index, state.step.stepId])).toEqual([
      [0, "start"],
      [1, "turn"],
      [2, "now"],
    ]);
  });

  it("keeps every reading and adds no note on a step that only highlights", () => {
    const [start] = canvasChartStoryStates(block);
    expect(start?.block.series).toEqual(block.series);
    expect([...(start?.highlight ?? [])]).toEqual(["pro"]);
  });

  it("zooms to the readings inside a step's range and writes its note on its reading", () => {
    const turn = canvasChartStoryStates(block)[1];
    expect(turn?.highlight).toBeUndefined();
    expect(
      turn?.block.series.map((series) => [
        series.seriesId,
        series.points.map((point) => [point.x, point.y, point.note]),
      ]),
    ).toEqual([
      [
        "team",
        [
          ["Q2", 520, undefined],
          ["Q3", 760, "Shared workspaces"],
          ["Q4", 980, undefined],
        ],
      ],
      [
        "pro",
        [
          ["Q2", 720, undefined],
          ["Q3", 740, undefined],
          ["Q4", 760, undefined],
        ],
      ],
    ]);
    // The chart as written is untouched.
    expect(block.series[0]?.points).toHaveLength(4);
  });

  it("reads an interval of numbers on a numeric axis, both ends included", () => {
    const numeric = chart({
      blockId: "latency",
      schemaVersion: 49,
      kind: "chart",
      chartType: "scatter",
      series: [
        {
          seriesId: "p50",
          label: "p50",
          points: [
            { x: 1, y: 10 },
            { x: 2, y: 12 },
            { x: 3, y: 30 },
            { x: 4, y: 11 },
          ],
        },
      ],
      story: [
        { stepId: "all", label: "All", text: "Every run." },
        { stepId: "spike", label: "Spike", text: "The third run.", range: { from: 2, to: 3 } },
      ],
    });
    const spike = canvasChartStoryStates(numeric)[1];
    expect(spike?.block.series[0]?.points.map((point) => point.x)).toEqual([2, 3]);
  });

  it("says what each step does to the chart in words", () => {
    expect(
      canvasChartStoryStates(block).map((state) => canvasChartStoryStateReading(block, state.step)),
    ).toEqual([
      "Highlights Pro.",
      "Shows Q2 through Q4. Notes Team at Q3: Shared workspaces",
      "Highlights Team.",
    ]);
    const plain = { stepId: "all", label: "All", text: "Everything." };
    expect(canvasChartStoryStateReading(block, decodeStep(plain, block))).toBe(
      "Shows every reading.",
    );
    expect(
      canvasChartStoryStateReading(
        block,
        decodeStep({ ...plain, highlight: ["team", "pro"] }, block),
      ),
    ).toBe("Highlights Team and Pro.");
  });

  it("takes the place of a reading's own note with the step's", () => {
    const [team, pro] = planMixStoryExample.series;
    if (team === undefined || pro === undefined) throw new Error("Expected two series.");
    const noted = chart({
      ...planMixStoryExample,
      series: [
        {
          ...team,
          points: team.points.map((point) =>
            point.x === "Q3" ? { ...point, note: "Own note" } : point,
          ),
        },
        pro,
      ],
    });
    const step = noted.story?.[1];
    if (step === undefined) throw new Error("Expected a second step.");
    const state = canvasChartStoryState(noted, step, 1);
    expect(state.block.series[0]?.points.find((point) => point.x === "Q3")?.note).toBe(
      "Shared workspaces",
    );
  });
});

/** A step decoded the way the chart decodes its own, so its ids carry their brand. */
function decodeStep(step: Record<string, unknown>, block: CanvasChartBlock) {
  const decoded = chart({ ...block, story: [step, { ...step, stepId: "again" }] });
  const first = decoded.story?.[0];
  if (first === undefined) throw new Error("Expected a step.");
  return first;
}
