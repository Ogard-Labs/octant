import type { HomeCardCustomization } from "@octant/contracts/shell";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { boardSources } from "./board/HomeBoard.test-fixtures";
import { HomePage, type HomePageProps } from "./HomePage";

const RECENT_WORK_ONLY: HomeCardCustomization = {
  order: [],
  visibility: [],
  board: [{ id: "recent-work", size: "small" }],
};

/** The page's own header. */
function pageHeader(): HTMLElement {
  const header = screen.getByRole("heading", { level: 1, name: "Home" }).closest("header");
  if (header === null) throw new Error("Home has no header");
  return header;
}

function renderHome(overrides: Partial<HomePageProps> = {}) {
  const onClose = vi.fn();
  render(
    <HomePage
      continuesHandovers={false}
      counts={{ needYou: 0, working: 0 }}
      customization={RECENT_WORK_ONLY}
      onClose={onClose}
      onCustomizationChange={vi.fn()}
      pullRequestsPart={false}
      sources={boardSources()}
      {...overrides}
    />,
  );
  return { onClose };
}

const today = () =>
  new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric" }).format(
    new Date(),
  );

describe("the Home page", () => {
  it("titles the page Home with today's date, and says just now once its reads have answered", async () => {
    renderHome();
    const page = screen.getByRole("region", { name: "Home" });
    expect(within(page).getByRole("heading", { level: 1, name: "Home" })).toBeVisible();

    expect(await within(page).findByText(`${today()} · Updated just now`)).toBeVisible();
  });

  it("names no time while a read it waits on has not answered", () => {
    renderHome({
      customization: { ...RECENT_WORK_ONLY, board: [{ id: "pull-requests", size: "wide" }] },
      sources: boardSources({
        pullRequests: {
          ...boardSources().pullRequests,
          load: () => new Promise(() => undefined),
        },
      }),
    });

    expect(screen.getByText(today())).toBeVisible();
    expect(screen.queryByText(/Updated/)).toBeNull();
  });

  it("puts the timeframe and Refresh at the header's end wherever the host reads activity", () => {
    const read = vi.fn(async () => {
      throw new Error("not read in this test");
    });
    renderHome({
      sources: boardSources({
        mode: "chat",
        activity: {
          read,
          choice: { sharedRange: { kind: "this-week" }, source: "github", pins: [] },
          onOpenThread: vi.fn(),
        },
      }),
    });
    const header = pageHeader();
    expect(within(header).getByRole("combobox", { name: "Activity timeframe" })).toBeVisible();
    expect(within(header).getByRole("button", { name: "Refresh Home" })).toBeVisible();
    // The week's figures are a widget on the board now, not a panel under it.
    expect(screen.queryByRole("region", { name: "Activity" })).toBeNull();
  });

  it("offers no timeframe where the host cannot read activity", () => {
    renderHome();
    const header = pageHeader();
    expect(within(header).queryByRole("combobox", { name: "Activity timeframe" })).toBeNull();
    expect(within(header).getByRole("button", { name: "Refresh Home" })).toBeVisible();
  });

  it("leaves for the workspace by its Back", async () => {
    const user = userEvent.setup();
    const { onClose } = renderHome();
    await user.click(screen.getByRole("button", { name: "Back to workspace" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
