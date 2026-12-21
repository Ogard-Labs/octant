import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { CanvasBlock, CanvasWhiteboardBlock } from "@octant/contracts/canvas";
import { onboardingWorkshopWhiteboardExample } from "@octant/domain";
import type { CanvasDocumentEditRuntime } from "./TextBlocks";
import { WhiteboardBlock, type CanvasWhiteboardAgentRuntime } from "./WhiteboardBlock";

function editing() {
  const onUpdateBlock = vi.fn<(block: CanvasBlock, coalesceKey?: string) => void>();
  const runtime: CanvasDocumentEditRuntime = { onUpdateBlock };
  return { onUpdateBlock, runtime };
}

function savedBoard(onUpdateBlock: ReturnType<typeof editing>["onUpdateBlock"]) {
  const block = onUpdateBlock.mock.lastCall?.[0];
  if (block?.kind !== "whiteboard") throw new Error("Expected a saved whiteboard.");
  return block;
}

function itemAt(board: CanvasWhiteboardBlock, itemId: string) {
  return board.items.find((item) => String(item.itemId) === itemId);
}

describe("WhiteboardBlock", () => {
  it("draws every note, shape, section, and connector, and reads as a list too", () => {
    const { container } = render(<WhiteboardBlock block={onboardingWorkshopWhiteboardExample()} />);

    expect(
      screen.getByRole("button", { name: "Note: Nobody finds the import button" }),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Diamond: Test with five people" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Section Ideas" })).toBeTruthy();
    expect(container.querySelectorAll(".canvas-whiteboard__connector")).toHaveLength(4);
    expect(container.querySelector('[data-style="dashed"]')).not.toBeNull();
    const list = container.querySelector(".canvas-whiteboard__outline");
    expect(list?.textContent).toContain("Where people stall");
    expect(list?.textContent).toContain("Start from a sample Project → Test with five people");
  });

  it("stays read-only without an edit runtime: no Add note, no words panel", () => {
    render(<WhiteboardBlock block={onboardingWorkshopWhiteboardExample()} />);

    expect(screen.getByRole("group", { name: "Onboarding workshop" })).toHaveAttribute(
      "data-editable",
      "false",
    );
    expect(screen.queryByRole("button", { name: "Add note" })).not.toBeInTheDocument();
    fireEvent.pointerDown(screen.getByRole("button", { name: "Note: Draft the sample Project" }), {
      button: 0,
      pointerId: 1,
    });
    expect(screen.queryByRole("button", { name: "Save words" })).not.toBeInTheDocument();
  });

  it("journals a dragged note's new position as one move", () => {
    const { onUpdateBlock, runtime } = editing();
    render(<WhiteboardBlock block={onboardingWorkshopWhiteboardExample()} editRuntime={runtime} />);
    const note = screen.getByRole("button", { name: "Note: Draft the sample Project" });

    fireEvent.pointerDown(note, { button: 0, clientX: 100, clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(note, { clientX: 140, clientY: 130, pointerId: 1 });
    fireEvent.pointerUp(note, { clientX: 140, clientY: 130, pointerId: 1 });

    expect(onUpdateBlock).toHaveBeenCalledTimes(1);
    expect(onUpdateBlock.mock.lastCall?.[1]).toBe("whiteboard-move:onboarding-workshop");
    expect(itemAt(savedBoard(onUpdateBlock), "draft")).toMatchObject({ x: 690, y: 258 });
  });

  it("moves a note as far as the pointer on a board fitted by its height", () => {
    const { onUpdateBlock, runtime } = editing();
    const { container } = render(
      <WhiteboardBlock block={onboardingWorkshopWhiteboardExample()} editRuntime={runtime} />,
    );
    const svg = container.querySelector<SVGSVGElement>(".canvas-whiteboard__svg");
    if (svg === null) throw new Error("Expected the board.");
    const [, , width = 0, height = 0] = (svg.getAttribute("viewBox") ?? "").split(" ").map(Number);
    // Drawn at its full width but half its height, the board is fitted by its
    // height: each screen pixel is two board units, not the one its width
    // alone would give.
    vi.spyOn(svg, "getBoundingClientRect").mockReturnValue({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      width,
      height: height / 2,
      right: width,
      bottom: height / 2,
      toJSON: () => ({}),
    });
    const note = screen.getByRole("button", { name: "Note: Draft the sample Project" });

    fireEvent.pointerDown(note, { button: 0, clientX: 100, clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(note, { clientX: 140, clientY: 130, pointerId: 1 });
    fireEvent.pointerUp(note, { clientX: 140, clientY: 130, pointerId: 1 });

    expect(itemAt(savedBoard(onUpdateBlock), "draft")).toMatchObject({ x: 730, y: 288 });
  });

  it("moves a note through the board's screen matrix where the window has one", () => {
    const { onUpdateBlock, runtime } = editing();
    const { container } = render(
      <WhiteboardBlock block={onboardingWorkshopWhiteboardExample()} editRuntime={runtime} />,
    );
    const svg = container.querySelector<SVGSVGElement>(".canvas-whiteboard__svg");
    if (svg === null) throw new Error("Expected the board.");
    // Three board units to a screen pixel, as a board fitted by its height
    // inside a scaled workspace might draw.
    Object.defineProperty(svg, "getScreenCTM", {
      configurable: true,
      value: () => ({ inverse: () => ({ a: 3, b: 0, c: 0, d: 3, e: -500, f: -500 }) }),
    });
    const note = screen.getByRole("button", { name: "Note: Draft the sample Project" });

    fireEvent.pointerDown(note, { button: 0, clientX: 100, clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(note, { clientX: 110, clientY: 120, pointerId: 1 });
    fireEvent.pointerUp(note, { clientX: 110, clientY: 120, pointerId: 1 });

    expect(itemAt(savedBoard(onUpdateBlock), "draft")).toMatchObject({ x: 680, y: 288 });
  });

  it("nudges a focused note with the arrow keys", async () => {
    const user = userEvent.setup();
    const { onUpdateBlock, runtime } = editing();
    render(<WhiteboardBlock block={onboardingWorkshopWhiteboardExample()} editRuntime={runtime} />);

    screen.getByRole("button", { name: "Note: Start from a sample Project" }).focus();
    await user.keyboard("{Shift>}{ArrowDown}{/Shift}");

    expect(itemAt(savedBoard(onUpdateBlock), "sample")).toMatchObject({ x: 330, y: 98 });
  });

  it("moves a section with the notes filed in it", () => {
    const { onUpdateBlock, runtime } = editing();
    render(<WhiteboardBlock block={onboardingWorkshopWhiteboardExample()} editRuntime={runtime} />);
    const section = screen.getByRole("button", { name: "Section Ideas" });

    fireEvent.pointerDown(section, { button: 0, clientX: 0, clientY: 0, pointerId: 1 });
    fireEvent.pointerMove(section, { clientX: 0, clientY: 40, pointerId: 1 });
    fireEvent.pointerUp(section, { clientX: 0, clientY: 40, pointerId: 1 });

    const board = savedBoard(onUpdateBlock);
    expect(itemAt(board, "sample")).toMatchObject({ y: 88 });
    expect(itemAt(board, "project-first")).toMatchObject({ y: 48 });
  });

  it("rewrites a selected note's words and saves them on request", async () => {
    const user = userEvent.setup();
    const { onUpdateBlock, runtime } = editing();
    render(<WhiteboardBlock block={onboardingWorkshopWhiteboardExample()} editRuntime={runtime} />);

    fireEvent.pointerDown(screen.getByRole("button", { name: "Note: Draft the sample Project" }), {
      button: 0,
      pointerId: 1,
    });
    const words = screen.getByLabelText("Words");
    await user.clear(words);
    await user.type(words, "Draft two sample Projects");
    await user.click(screen.getByRole("button", { name: "Save words" }));

    expect(onUpdateBlock.mock.lastCall?.[1]).toBe("whiteboard-words:onboarding-workshop");
    expect(itemAt(savedBoard(onUpdateBlock), "draft")).toMatchObject({
      text: "Draft two sample Projects",
    });
  });

  it("adds a note in view and removes a selected one with its connectors", async () => {
    const user = userEvent.setup();
    const { onUpdateBlock, runtime } = editing();
    const block = onboardingWorkshopWhiteboardExample();
    render(<WhiteboardBlock block={block} editRuntime={runtime} />);

    await user.click(screen.getByRole("button", { name: "Add note" }));
    expect(onUpdateBlock.mock.lastCall?.[1]).toBe("whiteboard-add:onboarding-workshop");
    expect(savedBoard(onUpdateBlock).items).toHaveLength(block.items.length + 1);

    fireEvent.pointerDown(
      screen.getByRole("button", { name: "Note: Start from a sample Project" }),
      {
        button: 0,
        pointerId: 1,
      },
    );
    await user.click(screen.getByRole("button", { name: "Remove" }));
    const removed = savedBoard(onUpdateBlock);
    expect(itemAt(removed, "sample")).toBeUndefined();
    expect(removed.connectors?.map((connector) => String(connector.connectorId))).toEqual([
      "c2",
      "c3",
    ]);
  });

  it("asks the Canvas's thread to turn a selected section into an outline", async () => {
    const user = userEvent.setup();
    const turnSection = vi.fn<CanvasWhiteboardAgentRuntime["turnSection"]>(async () => ({
      status: "sent" as const,
    }));
    render(
      <WhiteboardBlock
        agentRuntime={{ turnSection }}
        block={onboardingWorkshopWhiteboardExample()}
      />,
    );

    fireEvent.pointerDown(screen.getByRole("button", { name: "Section Ideas" }), {
      button: 0,
      pointerId: 1,
    });
    const turn = screen.getByRole("group", { name: "Turn Ideas into" });
    await user.click(within(turn).getByRole("button", { name: "Outline" }));

    expect(turnSection).toHaveBeenCalledWith({
      blockId: "onboarding-workshop",
      sectionId: "ideas",
      into: "outline",
    });
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(
        "Asked the agent to turn “Ideas” into an outline.",
      ),
    );
  });
});
