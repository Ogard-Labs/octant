import { describe, expect, it } from "vitest";
import {
  canvasChartStoryIssue,
  decodeCanvasBlock,
  type CanvasChartBlock,
} from "@octant/contracts/canvas";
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

describe("a data story over a long chart", () => {
  it("reads each reading's place a bounded number of times a step, not once per reading", () => {
    // Every read of a reading's place is counted, so the test measures work
    // rather than time: reading the axis again for each reading would read
    // two 400-reading series about 2 * 800 * 800 times a step.
    let reads = 0;
    const readings = (count: number) =>
      Array.from({ length: count }, (_, index) => {
        const x = `Week ${String(index + 1)}`;
        return {
          get x() {
            reads += 1;
            return x;
          },
          y: index,
        };
      });
    const count = 400;
    const block = {
      blockId: "weeks",
      kind: "chart",
      chartType: "line",
      title: "Weekly sign-ups",
      series: [
        { seriesId: "team", label: "Team", points: readings(count) },
        { seriesId: "pro", label: "Pro", points: readings(count) },
      ],
      story: [
        {
          stepId: "early",
          label: "Early",
          text: "The first weeks.",
          range: { from: "Week 1", to: "Week 100" },
        },
        {
          stepId: "late",
          label: "Late",
          text: "The last weeks.",
          range: { from: "Week 300", to: "Week 400" },
          note: { seriesId: "team", x: "Week 350", text: "Launch" },
        },
      ],
    } as unknown as CanvasChartBlock;
    const bound = 20 * 2 * count;

    reads = 0;
    expect(canvasChartStoryIssue(block)).toBeUndefined();
    expect(reads).toBeLessThan(bound);

    reads = 0;
    const [early, late] = canvasChartStoryStates(block);
    expect(reads).toBeLessThan(bound);
    expect(early?.block.series.map((series) => series.points.length)).toEqual([100, 100]);
    expect(late?.block.series.map((series) => series.points.length)).toEqual([101, 101]);
  });
});

/** A step decoded the way the chart decodes its own, so its ids carry their brand. */
function decodeStep(step: Record<string, unknown>, block: CanvasChartBlock) {
  const decoded = chart({ ...block, story: [step, { ...step, stepId: "again" }] });
  const first = decoded.story?.[0];
  if (first === undefined) throw new Error("Expected a step.");
  return first;
}
