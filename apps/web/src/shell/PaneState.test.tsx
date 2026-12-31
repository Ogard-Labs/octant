import { THREAD_STATUS_PRESENTATION } from "@octant/theme/status-presentation";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { PaneDockToolsContext, type PaneDockTools } from "./PaneDockTools";
import { PaneState } from "./PaneState";

const NEEDS_YOU = THREAD_STATUS_PRESENTATION.attention;
const WORKING = THREAD_STATUS_PRESENTATION.working;

function state(
  props: Partial<Parameters<typeof PaneState>[0]>,
  decisions?: PaneDockTools["decisions"],
) {
  const tools: PaneDockTools = {
    model: { buttons: [], more: [] },
    sidePanelShown: false,
    onPress: vi.fn(),
    onMenuAction: vi.fn(),
    onTogglePanel: vi.fn(),
    ...(decisions === undefined ? {} : { decisions }),
  };
  return render(
    <PaneDockToolsContext.Provider value={tools}>
      <PaneState active alone={false} state={undefined} {...props} />
    </PaneDockToolsContext.Provider>,
  );
}

describe("what a pane of a split says of its thread", () => {
  it.each([true, false])("says it in the sidebar's word (in use: %s)", (active) => {
    const { container } = state({ active, state: WORKING });
    expect(container).toHaveTextContent(/^Working$/);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("says nothing of a thread at rest", () => {
    expect(state({}).container).toBeEmptyDOMElement();
  });

  it("makes what waits in the pane in use a button that opens the decisions", async () => {
    const onOpen = vi.fn();
    const { container } = state({ state: NEEDS_YOU }, { count: 1, asks: "approval", onOpen });
    const button = screen.getByRole("button", { name: "Decisions, 1 waiting: permission" });
    // Said once, and one needs no number.
    expect(container).toHaveTextContent(/^Needs you$/);
    await userEvent.click(button);
    expect(onOpen).toHaveBeenCalledOnce();
  });

  it("counts them from two", () => {
    state({ state: NEEDS_YOU }, { count: 2, onOpen: vi.fn() });
    expect(screen.getByRole("button", { name: "Decisions, 2 waiting" })).toHaveTextContent(
      "Needs you2",
    );
  });

  it("keeps the state of a pane one is not in out of the way of the other's decisions", () => {
    const { container } = state({ active: false, state: NEEDS_YOU }, { count: 2, onOpen: vi.fn() });
    expect(container).toHaveTextContent(/^Needs you$/);
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("a thread with the window to itself", () => {
  it.each([WORKING, NEEDS_YOU])("leaves $label to its card and its last line", (presentation) => {
    const { container } = state(
      { alone: true, state: presentation },
      presentation === NEEDS_YOU ? { count: 1, onOpen: vi.fn() } : undefined,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("still leads to a decision that no card asks", () => {
    state({ alone: true }, { count: 1, onOpen: vi.fn() });
    expect(screen.getByRole("button", { name: "Decisions, 1 waiting" })).toBeVisible();
  });

  it.each([
    [1, "1 decision"],
    [2, "2 decisions"],
  ])("never says it waits for %i read out of a finished reply", (count, words) => {
    state({ alone: true }, { count, suggested: true, onOpen: vi.fn() });
    const button = screen.getByRole("button", { name: `Decisions, ${count} suggested` });
    expect(button).toHaveTextContent(words);
    expect(button.querySelector('[data-tone="held"]')).toBeNull();
  });
});
