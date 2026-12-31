import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CANVAS_SCHEMA_VERSION, decodeCanvasBlock } from "@octant/contracts/canvas";
import type { CanvasChartBlock } from "@octant/contracts/canvas";
import { chartExampleBlocks } from "@octant/domain";
import { describe, expect, it } from "vitest";
import { CanvasDocument } from "../CanvasDocument";
import { canvasFixture } from "../test-fixtures";

const spoken: Record<string, string> = {
  pie: "pie",
  donut: "donut",
  "stacked-bar": "stacked bar",
  "grouped-bar": "grouped bar",
  "bar-line": "bar and line",
};

/** A chart's legend buttons, without the copy actions every chart carries. */
function legendButtons(root: HTMLElement): ReadonlyArray<HTMLElement> {
  return within(root)
    .queryAllByRole("button")
    .filter((button) => !/^Copy /.test(button.textContent ?? ""));
}

describe("chart marks", () => {
  it.each(chartExampleBlocks())(
    "draws a $chartType chart with a legend and a data table",
    async (block) => {
      const user = userEvent.setup();
      render(<CanvasDocument definition={{ ...canvasFixture, blocks: [block] }} />);

      expect(
        screen.getByRole("img", {
          name: new RegExp(`${spoken[block.chartType] ?? block.chartType} chart`),
        }),
      ).toBeVisible();
      // A funnel is one series, and a lone line or bar is named by the Canvas
      // around it, so neither carries a legend; a waterfall and a bullet chart
      // key their marks in words, with nothing to hide.
      const lone = ["line", "bar"].includes(block.chartType) && block.series.length === 1;
      const keyed = ["funnel", "waterfall", "bullet"].includes(block.chartType);
      expect(legendButtons(document.body).length > 0).toBe(!keyed && !lone);
      const summary = screen.getByText("View chart data");
      expect(summary.tagName).toBe("SUMMARY");
      await user.click(summary);
      const region = screen.getByRole("region", { name: "Chart data" });
      expect(region).toHaveAttribute("tabindex", "0");
      expect(within(region).getByRole("table", { name: "Chart readings" })).toBeVisible();
    },
  );

  it("reads a waterfall's steps, a bullet's standing, and a slope's change in the data table", async () => {
    const user = userEvent.setup();
    const blocks = chartExampleBlocks().filter((block) =>
      ["waterfall", "bullet", "slope"].includes(block.chartType),
    );
    render(<CanvasDocument definition={{ ...canvasFixture, blocks }} />);
    for (const summary of screen.getAllByText("View chart data")) await user.click(summary);
    const [waterfall, bullet, slope] = screen.getAllByRole("table", { name: "Chart readings" });
    expect(
      within(waterfall as HTMLElement).getByRole("row", { name: /Support costs/ }),
    ).toHaveTextContent("Support costs\u2212140555");
    expect(
      within(waterfall as HTMLElement).getByRole("row", { name: /This year/ }),
    ).toHaveTextContent("This yearTotal510");
    expect(within(bullet as HTMLElement).getByRole("row", { name: /South/ })).toHaveTextContent(
      "South112100112%3 of 3",
    );
    expect(within(slope as HTMLElement).getByRole("row", { name: /Free/ })).toHaveTextContent(
      "Free6.96.4\u22120.5\u22127.2%",
    );
    // Every reading of a slope shares the chart's decimals: Pro's 8 reads 8.0.
    expect(within(slope as HTMLElement).getByRole("row", { name: /Pro/ })).toHaveTextContent(
      "Pro7.88.0+0.2+2.6%",
    );
    // A waterfall keys its rises, falls, and totals in words, not by colour alone.
    expect(screen.getAllByRole("list", { name: "Key" })[0]).toHaveTextContent("RiseFallTotal");
  });

  it("hides a pie slice from the legend and keeps the reading in the data table", async () => {
    const user = userEvent.setup();
    const pie = chartExampleBlocks().find((block) => block.chartType === "pie");
    if (pie === undefined) throw new Error("Pie example is missing.");
    render(<CanvasDocument definition={{ ...canvasFixture, blocks: [pie] }} />);

    const figure = document.querySelector(".canvas-block__chart--pie");
    if (figure === null) throw new Error("Pie chart was not drawn.");
    expect(figure.querySelector("svg [data-slice='Product']")).not.toBeNull();
    await user.click(within(figure as HTMLElement).getByRole("button", { name: "Product" }));
    expect(within(figure as HTMLElement).getByRole("button", { name: "Product" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(figure.querySelector("svg [data-slice='Product']")).toBeNull();

    expect(
      within(figure as HTMLElement).getByRole("table", { name: "Chart readings" }),
    ).toHaveTextContent("Product");
  });

  it.each(["stacked-bar", "bar-line"])(
    "draws a %s chart at the figure's width, with its values on the axis in the label face",
    (chartType) => {
      const block = chartExampleBlocks().find((candidate) => candidate.chartType === chartType);
      if (block === undefined) throw new Error(`${chartType} example is missing.`);
      render(<CanvasDocument definition={{ ...canvasFixture, blocks: [block] }} />);
      const figure = document.querySelector(`.canvas-block__chart--${chartType}`);
      if (figure === null) throw new Error(`${chartType} chart was not drawn.`);
      // Drawn in real pixels, as the other bar charts are, so its labels stay
      // at the interface size rather than growing with a stretched picture.
      const svg = figure.querySelector("svg.canvas-chart__svg");
      expect(svg?.getAttribute("viewBox")).toBe(`0 0 ${svg?.getAttribute("width") ?? ""} 200`);
      expect(figure.querySelectorAll(".canvas-chart__tick").length).toBeGreaterThan(1);
      expect(figure.querySelector(".canvas-chart .canvas-block__chart-label")).not.toBeNull();
    },
  );

  it("hides a stacked series from the legend", async () => {
    const user = userEvent.setup();
    const stacked = chartExampleBlocks().find((block) => block.chartType === "stacked-bar");
    if (stacked === undefined) throw new Error("Stacked bar example is missing.");
    render(<CanvasDocument definition={{ ...canvasFixture, blocks: [stacked] }} />);

    const figure = document.querySelector(".canvas-block__chart--stacked-bar");
    if (figure === null) throw new Error("Stacked bar chart was not drawn.");
    expect(figure.querySelector("svg [data-series='0']")).not.toBeNull();
    await user.click(within(figure as HTMLElement).getByRole("button", { name: "Product" }));
    expect(figure.querySelector("svg [data-series='0']")).toBeNull();
    expect(figure.querySelector("svg [data-series='1']")).not.toBeNull();
  });

  it("caps pie legend buttons without dropping slices from the chart or data table", () => {
    const pie = chartBlock({
      blockId: "many-slices",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "chart",
      chartType: "pie",
      series: [
        {
          seriesId: "share",
          label: "Share",
          points: Array.from({ length: 30 }, (_, index) => ({
            x: `Slice ${String(index + 1)}`,
            y: 1,
          })),
        },
      ],
    });
    render(<CanvasDocument definition={{ ...canvasFixture, blocks: [pie] }} />);

    const figure = document.querySelector(".canvas-block__chart--pie");
    if (figure === null) throw new Error("Pie chart was not drawn.");
    expect(legendButtons(figure as HTMLElement)).toHaveLength(24);
    expect(figure.querySelectorAll("svg [data-slice]")).toHaveLength(30);
    expect(within(figure as HTMLElement).getAllByRole("row")).toHaveLength(31);
  });

  it("lists every scatter reading in the data table when an x value repeats", () => {
    const scatter = chartBlock({
      blockId: "repeat-x",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "chart",
      chartType: "scatter",
      series: [
        {
          seriesId: "points",
          label: "Points",
          points: [
            { x: 1, y: 2 },
            { x: 1, y: 5 },
          ],
        },
      ],
    });
    render(<CanvasDocument definition={{ ...canvasFixture, blocks: [scatter] }} />);

    const figure = document.querySelector(".canvas-block__chart--scatter");
    if (figure === null) throw new Error("Scatter chart was not drawn.");
    const rows = within(figure as HTMLElement).getAllByRole("row");
    // one header plus one row per reading: neither duplicate x is collapsed.
    expect(rows).toHaveLength(3);
    expect(figure.textContent).toContain("2");
    expect(figure.textContent).toContain("5");
  });

  it("keeps numeric and string categories distinct in the axis and data table", () => {
    const grouped = chartBlock({
      blockId: "mixed-x",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "chart",
      chartType: "grouped-bar",
      series: [
        {
          seriesId: "east",
          label: "East",
          points: [
            { x: 1, y: 10 },
            { x: "1", y: 20 },
          ],
        },
        {
          seriesId: "west",
          label: "West",
          points: [
            { x: 1, y: 3 },
            { x: "1", y: 7 },
          ],
        },
      ],
    });
    render(<CanvasDocument definition={{ ...canvasFixture, blocks: [grouped] }} />);

    const figure = document.querySelector(".canvas-block__chart--grouped-bar");
    if (figure === null) throw new Error("Grouped bar chart was not drawn.");
    const labels = [...figure.querySelectorAll(".canvas-block__chart-label")].map(
      (node) => node.textContent,
    );
    expect(labels).toEqual(["1", "1"]);
    const rows = within(figure as HTMLElement).getAllByRole("row");
    expect(rows).toHaveLength(3);
    expect(
      within(rows[1] as HTMLElement)
        .getAllByRole("cell")
        .map((cell) => cell.textContent),
    ).toEqual(["10", "3"]);
    expect(
      within(rows[2] as HTMLElement)
        .getAllByRole("cell")
        .map((cell) => cell.textContent),
    ).toEqual(["20", "7"]);
  });
  it("leads a lone trend with its last reading and its change since the first", () => {
    const trend = chartBlock({
      blockId: "signups",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "chart",
      chartType: "line",
      series: [
        {
          seriesId: "signups",
          label: "Signups",
          points: [
            { x: "W1", y: 120 },
            { x: "W2", y: 180 },
            { x: "W5", y: 310 },
          ],
        },
      ],
    });
    const { container } = render(
      <CanvasDocument definition={{ ...canvasFixture, blocks: [trend] }} />,
    );
    const headline = container.querySelector(".canvas-chart__headline");
    expect(headline?.textContent).toBe("310W5+158% since W1");
    // Only the last reading carries a point until the pointer asks for another.
    expect(container.querySelectorAll(".canvas-chart__dot")).toHaveLength(1);
  });
});

describe("chart titles and callouts", () => {
  const chart = (chartType: string) => {
    const block = chartExampleBlocks().find((candidate) => candidate.chartType === chartType);
    if (block === undefined) throw new Error(`${chartType} example is missing.`);
    return block;
  };

  it("states the chart's finding above it and draws a callout beside the point it names", () => {
    render(<CanvasDocument definition={{ ...canvasFixture, blocks: [chart("line")] }} />);

    const figure = document.querySelector(".canvas-block__chart--line");
    if (!(figure instanceof HTMLElement)) throw new Error("Line chart was not drawn.");
    const caption = figure.querySelector("figcaption");
    expect(caption).toHaveTextContent("Up 2,304 subscribers this year, most of it before May");
    expect(caption).toHaveTextContent("Email subscribers at the end of each month, 2026");
    expect(figure.querySelector("svg .canvas-chart__note")).toHaveTextContent("+344 on Jan 25");
    // The point keeps a dot to anchor its note, and reads the note aloud.
    expect(
      within(figure)
        .getByRole("img", { name: /line chart/ })
        .querySelector("[aria-label='Subscribers: 7,808, +344 on Jan 25']"),
    ).not.toBeNull();
  });

  it("leaves the emphasized bar in its series colour and the rest muted, and says so in the table", async () => {
    const user = userEvent.setup();
    render(<CanvasDocument definition={{ ...canvasFixture, blocks: [chart("bar")] }} />);

    const figure = document.querySelector(".canvas-block__chart--bar");
    if (!(figure instanceof HTMLElement)) throw new Error("Bar chart was not drawn.");
    const bars = [...figure.querySelectorAll("svg rect.canvas-chart__bar")];
    expect(bars).toHaveLength(5);
    expect(bars.filter((bar) => bar.getAttribute("data-muted") === "true")).toHaveLength(4);
    expect(bars[3]).not.toHaveAttribute("data-muted");
    expect(bars[3]).toHaveAttribute("aria-label", "Net new: 210, +210, highlighted");

    await user.click(within(figure).getByText("View chart data"));
    const table = within(figure).getByRole("table", { name: "Chart readings" });
    expect(within(table).getByRole("columnheader", { name: "Note" })).toBeVisible();
    expect(table).toHaveTextContent("+210 · Highlighted");
  });
});

describe("benchmarks against a budget", () => {
  function benchmark(): CanvasChartBlock {
    const block = chartExampleBlocks().find(
      (candidate) => String(candidate.blockId) === "latency-budget",
    );
    if (block === undefined) throw new Error("Benchmark example is missing.");
    return block;
  }

  it("lays the bars on their side with each operation named whole and each value written at its bar", () => {
    render(<CanvasDocument definition={{ ...canvasFixture, blocks: [benchmark()] }} />);
    const figure = document.querySelector(".canvas-block__chart--grouped-bar");
    if (!(figure instanceof HTMLElement)) throw new Error("Benchmark chart was not drawn.");

    const categories = [...figure.querySelectorAll("svg .canvas-chart__category")].map(
      (node) => node.textContent,
    );
    expect(categories).toEqual([
      "Scroll 25 rows (p99)",
      "Sender search",
      "Date grouping",
      "Text search",
    ]);
    const written = [...figure.querySelectorAll("svg .canvas-chart__value")].map(
      (node) => node.textContent,
    );
    expect(written).toContain("144.1 ms");
    expect(written).toContain("47.4 ms  316× slower");
    // A log axis reads decades through the values' own reading, and the unit
    // is written once on the largest.
    const ticks = [...figure.querySelectorAll("svg .canvas-chart__tick")].map(
      (node) => node.textContent,
    );
    expect(ticks).toEqual(["0.1", "1", "10", "100", "1,000 ms"]);
    expect(
      [...figure.querySelectorAll("svg .canvas-chart__reference-label")].map(
        (node) => node.textContent,
      ),
    ).toEqual(["8.3 ms (120 Hz)", "16.7 ms (60 Hz)"]);
  });

  it("draws a bar past the 60 Hz budget in its danger tone and names the budget aloud, in the legend, and in the table", async () => {
    const user = userEvent.setup();
    render(<CanvasDocument definition={{ ...canvasFixture, blocks: [benchmark()] }} />);
    const figure = document.querySelector(".canvas-block__chart--grouped-bar");
    if (!(figure instanceof HTMLElement)) throw new Error("Benchmark chart was not drawn.");

    const flagged = figure.querySelector(
      "rect[aria-label='5,041 messages: 144.1 ms, above 16.7 ms (60 Hz)']",
    );
    expect(flagged).toHaveAttribute("data-tone", "danger");
    const within60 = figure.querySelector("rect[aria-label='2,541 messages: 1.17 ms']");
    expect(within60).not.toHaveAttribute("data-tone");
    // The tone is keyed in words beside the series.
    expect(within(figure).getByText("Above 16.7 ms (60 Hz)")).toBeVisible();

    fireEvent.focus(flagged as Element);
    expect(screen.getByRole("tooltip")).toHaveTextContent("144.1 ms · above 16.7 ms (60 Hz)");
    fireEvent.blur(flagged as Element);

    await user.click(within(figure).getByText("View chart data"));
    const readings = within(figure).getByRole("table", { name: "Chart readings" });
    expect(within(readings).getByRole("row", { name: /Text search/ })).toHaveTextContent(
      "51.5 ms · above 16.7 ms (60 Hz)144.1 ms · above 16.7 ms (60 Hz)",
    );
    const lines = within(figure).getByRole("table", { name: "Reference lines" });
    expect(within(lines).getByRole("row", { name: /16.7 ms \(60 Hz\)/ })).toHaveTextContent(
      "16.67 msBars above it",
    );
  });

  it("draws upright grouped bars on a value axis with their budget line and values", () => {
    const upright = chartBlock({
      ...benchmark(),
      blockId: "upright",
      orientation: undefined,
      scale: undefined,
    });
    render(<CanvasDocument definition={{ ...canvasFixture, blocks: [upright] }} />);
    const figure = document.querySelector(".canvas-block__chart--grouped-bar");
    if (!(figure instanceof HTMLElement)) throw new Error("Upright chart was not drawn.");
    // Grouped bars now read against labelled gridlines like a bar chart.
    expect(figure.querySelectorAll("svg .canvas-chart__tick").length).toBeGreaterThan(1);
    expect(figure.querySelectorAll("svg rect.canvas-chart__bar")).toHaveLength(8);
    // 27.6, 51.5, 47.4, 33.3, and 144.1 ms are past the 16.67 ms budget.
    expect(figure.querySelectorAll("svg rect.canvas-chart__bar[data-tone='danger']")).toHaveLength(
      5,
    );
    expect(figure.querySelectorAll("svg .canvas-chart__reference-line")).toHaveLength(2);
  });
});

describe("chart tooltip", () => {
  function barBlock(format?: "compact" | "bytes") {
    return chartBlock({
      blockId: "requests",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "chart",
      chartType: "bar",
      ...(format === undefined ? {} : { format }),
      series: [
        {
          seriesId: "requests",
          label: "Requests",
          points: [
            { x: "Mon", y: format === "compact" ? 1_360_000 : 12 },
            { x: "Tue", y: 8 },
          ],
        },
      ],
    });
  }

  function renderBar(format?: "compact" | "bytes") {
    render(<CanvasDocument definition={{ ...canvasFixture, blocks: [barBlock(format)] }} />);
    const figure = document.querySelector(".canvas-block__chart--bar");
    if (figure === null) throw new Error("Bar chart was not drawn.");
    const mark = figure.querySelector("svg rect.canvas-block__chart-mark");
    if (mark === null) throw new Error("Bar mark was not drawn.");
    return figure as HTMLElement;
  }

  it("shows the series and value on hover and clears it when the pointer leaves", () => {
    const figure = renderBar();
    const mark = figure.querySelector("svg rect.canvas-block__chart-mark");
    if (mark === null) throw new Error("Bar mark was not drawn.");

    fireEvent.pointerEnter(mark);
    const tip = screen.getByRole("tooltip");
    expect(tip).toHaveTextContent("Requests");
    expect(tip).toHaveTextContent("12");

    fireEvent.pointerLeave(mark);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("follows keyboard focus so a mark is readable without a pointer", () => {
    const figure = renderBar();
    const mark = figure.querySelector("svg rect.canvas-block__chart-mark");
    if (mark === null) throw new Error("Bar mark was not drawn.");
    expect(mark.getAttribute("tabindex")).toBe("0");

    fireEvent.focus(mark);
    expect(screen.getByRole("tooltip")).toHaveTextContent("Requests");
    expect(screen.getByRole("tooltip").textContent).toContain("12");

    fireEvent.blur(mark);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("reads a named format in the tooltip and the disclosed table", () => {
    const figure = renderBar("compact");
    const mark = figure.querySelector("svg rect.canvas-block__chart-mark");
    if (mark === null) throw new Error("Bar mark was not drawn.");

    fireEvent.focus(mark);
    // The reading is the shared compact reading, never the raw integer.
    expect(screen.getByRole("tooltip").textContent).toContain("M");
    expect(screen.getByRole("tooltip").textContent).not.toContain("1360000");
  });

  it("serves a non-cartesian chart through the same tooltip and follows keyboard focus", () => {
    const pie = chartBlock({
      blockId: "shares",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "chart",
      chartType: "pie",
      series: [
        {
          seriesId: "share",
          label: "Share",
          points: [
            { x: "Direct", y: 60 },
            { x: "Referral", y: 40 },
          ],
        },
      ],
    });
    render(<CanvasDocument definition={{ ...canvasFixture, blocks: [pie] }} />);
    const figure = document.querySelector(".canvas-block__chart--pie");
    if (figure === null) throw new Error("Pie chart was not drawn.");
    const mark = figure.querySelector("svg path.canvas-block__chart-mark");
    if (mark === null) throw new Error("Pie mark was not drawn.");
    expect(mark.getAttribute("tabindex")).toBe("0");

    fireEvent.focus(mark);
    expect(screen.getByRole("tooltip")).toHaveTextContent("Direct");
    expect(screen.getByRole("tooltip").textContent).toContain("60");

    fireEvent.blur(mark);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });
});

describe("funnel, radar, and sankey charts", () => {
  function example(chartType: string): CanvasChartBlock {
    const block = chartExampleBlocks().find((candidate) => candidate.chartType === chartType);
    if (block === undefined) throw new Error(`${chartType} example is missing.`);
    return block;
  }

  function figureOf(chartType: string): HTMLElement {
    render(<CanvasDocument definition={{ ...canvasFixture, blocks: [example(chartType)] }} />);
    const figure = document.querySelector(`.canvas-block__chart--${chartType}`);
    if (!(figure instanceof HTMLElement)) throw new Error(`${chartType} chart was not drawn.`);
    return figure;
  }

  it("reads a funnel stage's share of the first stage and of the stage before, by keyboard and in the table", async () => {
    const user = userEvent.setup();
    const figure = figureOf("funnel");
    const stage = within(figure).getByRole("img").querySelectorAll("rect.canvas-chart__bar")[1];
    if (stage === undefined) throw new Error("Funnel stage was not drawn.");
    expect(stage.getAttribute("tabindex")).toBe("0");
    fireEvent.focus(stage);
    const tip = screen.getByRole("tooltip");
    expect(tip).toHaveTextContent("Started trial");
    expect(tip).toHaveTextContent("25% of Visited pricing");
    expect(tip).toHaveTextContent("25% of the stage before");
    fireEvent.blur(stage);

    await user.click(within(figure).getByText("View chart data"));
    const table = within(figure).getByRole("table", { name: "Chart readings" });
    expect(within(table).getByRole("columnheader", { name: "Of stage before" })).toBeVisible();
    expect(within(table).getByRole("row", { name: /Paid 410 3.3% 33.1%/ })).toBeVisible();
  });

  it("lists every radar series at the focused axis and hides a series from the legend", async () => {
    const user = userEvent.setup();
    const figure = figureOf("radar");
    const vertex = figure.querySelector("circle.canvas-chart__dot[data-series='0']");
    if (vertex === null) throw new Error("Radar vertex was not drawn.");
    expect(vertex.getAttribute("tabindex")).toBe("0");
    fireEvent.focus(vertex);
    const tip = screen.getByRole("tooltip");
    expect(tip).toHaveTextContent("Latency");
    expect(tip).toHaveTextContent("Managed");
    expect(tip).toHaveTextContent("Self-hosted");
    fireEvent.blur(vertex);

    await user.click(within(figure).getByRole("button", { name: "Self-hosted" }));
    expect(figure.querySelector("svg [data-series='1']")).toBeNull();
    expect(figure.querySelector("svg [data-series='0']")).not.toBeNull();
    await user.click(within(figure).getByText("View chart data"));
    expect(within(figure).getByRole("columnheader", { name: "Axis" })).toBeVisible();
  });

  it("names a sankey flow by keyboard, drops a hidden node's flows, and lists every flow", async () => {
    const user = userEvent.setup();
    const figure = figureOf("sankey");
    const bands = () => figure.querySelectorAll("path.canvas-chart__flow");
    expect(bands()).toHaveLength(8);
    const band = bands()[0];
    if (band === undefined) throw new Error("Sankey band was not drawn.");
    expect(band.getAttribute("tabindex")).toBe("0");
    fireEvent.focus(band);
    expect(screen.getByRole("tooltip")).toHaveTextContent("Search → Docs");
    expect(screen.getByRole("tooltip")).toHaveTextContent("5.2K");
    fireEvent.blur(band);

    await user.click(within(figure).getByRole("button", { name: "Pricing" }));
    expect(within(figure).getByRole("button", { name: "Pricing" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    // Pricing carries four of the eight flows.
    expect(bands()).toHaveLength(4);

    await user.click(within(figure).getByText("View chart data"));
    const table = within(figure).getByRole("table", { name: "Chart readings" });
    expect(within(table).getAllByRole("row")).toHaveLength(9);
    expect(within(table).getByRole("row", { name: /Pricing Left 1.9K 55.9%/ })).toBeVisible();
  });

  it("gives a crowded sankey column and a long sankey chain room instead of overlapping them", () => {
    const sankey = (links: ReadonlyArray<{ source: string; target: string; value: number }>) =>
      chartBlock({
        blockId: `sankey-${String(links.length)}`,
        schemaVersion: CANVAS_SCHEMA_VERSION,
        kind: "chart",
        chartType: "sankey",
        series: [],
        links,
      });
    const fan = sankey(
      Array.from({ length: 63 }, (_value, index) => ({
        source: `Source ${String(index)}`,
        target: "Sink",
        value: 1,
      })),
    );
    const chain = sankey(
      Array.from({ length: 63 }, (_value, index) => ({
        source: `Step ${String(index)}`,
        target: `Step ${String(index + 1)}`,
        value: 1,
      })),
    );
    render(<CanvasDocument definition={{ ...canvasFixture, blocks: [fan, chain] }} />);
    const [fanSvg, chainSvg] = [
      ...document.querySelectorAll(".canvas-block__chart--sankey svg.canvas-chart__svg"),
    ];
    if (fanSvg === undefined || chainSvg === undefined) throw new Error("Sankeys were not drawn.");

    const sources = [...fanSvg.querySelectorAll("rect.canvas-chart__node")]
      .filter((node) => Number(node.getAttribute("x")) === 0)
      .map((node) => ({
        y: Number(node.getAttribute("y")),
        h: Number(node.getAttribute("height")),
      }))
      .sort((a, b) => a.y - b.y);
    expect(sources).toHaveLength(63);
    for (const [index, node] of sources.entries()) {
      expect(node.h).toBeGreaterThanOrEqual(3);
      const next = sources[index + 1];
      if (next !== undefined) expect(node.y + node.h).toBeLessThanOrEqual(next.y);
    }

    const xs = [...chainSvg.querySelectorAll("rect.canvas-chart__node")].map((node) =>
      Number(node.getAttribute("x")),
    );
    for (let index = 1; index < xs.length; index += 1) {
      expect((xs[index] ?? 0) - (xs[index - 1] ?? 0)).toBeGreaterThanOrEqual(56);
    }
    expect(chainSvg.closest(".canvas-chart__scroll")).not.toBeNull();
  });
});

describe("a chart's data story", () => {
  it("pins the chart beside its steps and takes a step's state when the reader moves to it", async () => {
    const user = userEvent.setup();
    const story = chartExampleBlocks().find((block) => String(block.blockId) === "plan-mix-story");
    if (story === undefined) throw new Error("Story example is missing.");
    render(<CanvasDocument definition={{ ...canvasFixture, blocks: [story] }} />);

    const steps = screen.getByRole("list", { name: "Story steps" });
    const [first, second] = within(steps).getAllByRole("button");
    if (first === undefined || second === undefined) throw new Error("Story steps are missing.");
    expect(
      within(steps)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["Pro led as the year began", "Team caught up in the summer", "Team now leads"]);
    expect(first).toHaveAttribute("aria-current", "step");
    expect(screen.getByText(/Step 1 of 3/).parentElement).toHaveTextContent(
      "Step 1 of 3 Highlights Pro.",
    );
    // The first step keeps the hue on Pro and draws Team in the muted ink.
    expect(document.querySelector("svg [data-series-id='team']")).toHaveAttribute(
      "data-dimmed",
      "true",
    );
    expect(document.querySelector("svg [data-series-id='pro']")).not.toHaveAttribute("data-dimmed");

    await user.click(second);
    expect(second).toHaveAttribute("aria-current", "step");
    expect(first).not.toHaveAttribute("aria-current");
    expect(screen.getByText(/Step 2 of 3/).parentElement).toHaveTextContent(
      "Step 2 of 3 Shows Q2 through Q4. Notes Team at Q3: Shared workspaces",
    );
    expect(document.querySelector("svg [data-dimmed]")).toBeNull();
    expect(document.querySelector(".canvas-chart__note")).toHaveTextContent("Shared workspaces");
    // One chart is drawn, zoomed to the step's range, and the readings of the
    // whole chart are written once under the story.
    expect(screen.getAllByRole("img", { name: /line chart/ })).toHaveLength(1);
    expect(screen.getAllByText("View chart data")).toHaveLength(1);
  });
});

describe("drilling into a chart drawn from a sheet", () => {
  const sheet = decodeCanvasBlock({
    schemaVersion: CANVAS_SCHEMA_VERSION,
    blockId: "sales",
    kind: "spreadsheet",
    title: "Sales",
    sheets: [
      {
        sheetId: "orders",
        name: "Orders",
        columns: [
          { id: "region", label: "Region", type: "text" },
          { id: "amount", label: "Amount", type: "number" },
        ],
        rows: [
          { id: "r1", cells: ["North", 100] },
          { id: "r2", cells: ["South", 250] },
          { id: "r3", cells: ["North", 40] },
        ],
      },
    ],
  });
  const bound = (chartType: "bar" | "pie") =>
    chartBlock({
      schemaVersion: CANVAS_SCHEMA_VERSION,
      blockId: `by-region-${chartType}`,
      kind: "chart",
      chartType,
      title: "South leads on orders",
      series: [],
      sourceSheet: {
        blockId: "sales",
        sheetId: "orders",
        categoryRange: "A1:A3",
        series: [{ label: "Amount", valueRange: "B1:B3" }],
      },
    });

  it("opens the rows behind a bar's category from the keyboard and closes them again", async () => {
    const user = userEvent.setup();
    render(<CanvasDocument definition={{ ...canvasFixture, blocks: [sheet, bound("bar")] }} />);

    fireEvent.keyDown(screen.getByLabelText("Amount: 40"), { key: "Enter" });
    const drill = screen.getByRole("region", { name: "Rows behind North" });
    expect(within(drill).getByText("North: 2 rows on Orders")).toBeVisible();
    const rows = within(drill).getAllByRole("row").slice(1);
    expect(rows.map((row) => row.textContent)).toEqual(["1North100", "3North40"]);
    // A number column reads as the artifact's own tables do, its heading with it.
    expect(within(drill).getByRole("columnheader", { name: "Amount" })).toHaveClass(
      "canvas-block__table-head--number",
    );
    expect(within(drill).getByRole("cell", { name: "100" })).toHaveClass("num-col");
    expect(within(drill).getAllByRole("cell", { name: "North" })[0]).not.toHaveClass("num-col");

    await user.click(within(drill).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("region", { name: "Rows behind North" })).toBeNull();
  });

  it("opens the rows behind a slice it is clicked on", async () => {
    const user = userEvent.setup();
    render(<CanvasDocument definition={{ ...canvasFixture, blocks: [sheet, bound("pie")] }} />);

    const slice = document.querySelector(".canvas-block__chart-slice[data-slice='South']");
    if (slice === null) throw new Error("The South slice was not drawn.");
    await user.click(slice);
    const drill = screen.getByRole("region", { name: "Rows behind South" });
    expect(within(drill).getByText("South: 1 row on Orders")).toBeVisible();
  });

  it("leaves a chart with its own readings without a drill", () => {
    const own = chartExampleBlocks().find((block) => block.chartType === "bar");
    if (own === undefined) throw new Error("Bar example is missing.");
    render(<CanvasDocument definition={{ ...canvasFixture, blocks: [own] }} />);
    expect(document.querySelector(".canvas-block__chart[data-drill]")).toBeNull();
  });
});

function chartBlock(value: unknown): CanvasChartBlock {
  const block = decodeCanvasBlock(value);
  if (block.kind !== "chart") {
    throw new Error("Chart fixture did not decode as a chart block.");
  }
  return block;
}
