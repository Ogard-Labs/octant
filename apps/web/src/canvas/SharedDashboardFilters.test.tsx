import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { CanvasStaticExportDocument } from "@octant/contracts/canvas-share";
import { describe, expect, it } from "vitest";
import { SharedDashboardFilterNote, SharedDashboardFilters } from "./SharedDashboardFilters";

type SharedBlock = CanvasStaticExportDocument["blocks"][number];

const chart = {
  blockId: "spend",
  schemaVersion: 42,
  kind: "chart",
  chartType: "bar",
  series: [
    {
      seriesId: "series-1",
      label: "Cost",
      points: [
        { x: "Jan", y: 100 },
        { x: "Feb", y: 250 },
        { x: "Mar", y: 40 },
      ],
    },
  ],
} as unknown as SharedBlock;

const tile = {
  blockId: "tile",
  schemaVersion: 42,
  kind: "metric",
  label: "Open orders",
  value: 12,
} as unknown as SharedBlock;

const dashboard = {
  blockId: "board",
  schemaVersion: 42,
  kind: "dashboard",
  title: "Orders",
  cells: [{ blockId: "spend" }, { blockId: "tile" }],
  filters: {
    filters: [{ label: "Region", values: ["North", "South"] }],
    charts: [{ blockId: "spend", points: [[0], [1], [0]] }],
  },
} as unknown as Extract<SharedBlock, { readonly kind: "dashboard" }>;

function Grid() {
  return (
    <SharedDashboardFilters dashboard={dashboard}>
      {(bar, filtered) => (
        <>
          {bar}
          {[chart, tile].map((block) => {
            const cell = filtered(block);
            return (
              <section aria-label={String(block.blockId)} key={String(block.blockId)}>
                {cell.block.kind === "chart"
                  ? cell.block.series.flatMap((series) =>
                      series.points.map((point) => <span key={point.x}>{point.x}</span>),
                    )
                  : null}
                <SharedDashboardFilterNote cell={cell} />
              </section>
            );
          })}
        </>
      )}
    </SharedDashboardFilters>
  );
}

describe("SharedDashboardFilters", () => {
  it("starts at All, then hides the points a pick leaves out and marks the cell it misses", async () => {
    const user = userEvent.setup();
    render(<Grid />);
    const picker = screen.getByRole("combobox", { name: "Region" });
    expect(picker).toHaveTextContent("All");
    expect(screen.getByRole("region", { name: "spend" })).toHaveTextContent("JanFebMar");
    expect(screen.queryByText("The filters do not apply here.")).toBeNull();

    await user.click(picker);
    await user.click(await screen.findByRole("option", { name: "North" }));

    expect(screen.getByRole("region", { name: "spend" })).toHaveTextContent("JanMar");
    expect(screen.getByRole("region", { name: "tile" })).toHaveTextContent(
      "The filters do not apply here.",
    );
  });

  it("draws no bar for a dashboard shared without filters", () => {
    const { filters: _filters, ...plain } = dashboard;
    render(
      <SharedDashboardFilters dashboard={plain}>
        {(bar) => <div data-testid="bar">{bar}</div>}
      </SharedDashboardFilters>,
    );
    expect(screen.getByTestId("bar")).toBeEmptyDOMElement();
  });
});
