import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  CANVAS_SCHEMA_VERSION,
  decodeCanvasBlock,
  type CanvasBlock,
  type CanvasImageBlock,
  type CanvasWhiteboardBlock,
} from "@octant/contracts/canvas";
import { onboardingWorkshopWhiteboardExample } from "@octant/domain";
import { CANVAS_BOARD_STARTER_TEXT } from "@octant/domain/canvas-quick-starts";
import type { DesignAssetRuntime } from "./designDocument";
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

const PIXEL =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

function picturedBoard() {
  const sketch = decodeCanvasBlock({
    blockId: "sketch",
    schemaVersion: CANVAS_SCHEMA_VERSION,
    kind: "image",
    generatedImageId: "11111111-1111-4111-8111-111111111111",
    alt: "A sketch of the sign-up screen",
  }) as CanvasImageBlock;
  const board = decodeCanvasBlock({
    blockId: "flow",
    schemaVersion: CANVAS_SCHEMA_VERSION,
    kind: "whiteboard",
    title: "Sign-up flow",
    items: [
      { itemId: "start", type: "note", text: "Open the app", x: 20, y: 20 },
      {
        itemId: "screen",
        type: "image",
        imageBlockId: "sketch",
        x: 300,
        y: 20,
        width: 320,
        height: 200,
      },
    ],
    connectors: [{ connectorId: "to-screen", from: "start", to: "screen" }],
  }) as CanvasWhiteboardBlock;
  return { sketch, board };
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

  it("asks the host for a picture the board places and draws it whole in its box, named by its alt text", async () => {
    const { sketch, board } = picturedBoard();
    const resolve = vi.fn<DesignAssetRuntime["resolve"]>(async () => [
      { assetId: "image" as never, status: "resolved", mediaType: "image/png", data: PIXEL },
    ]);
    const { container } = render(
      <WhiteboardBlock assetRuntime={{ resolve }} block={board} images={[sketch]} />,
    );

    expect(
      screen.getByRole("button", { name: "Image: A sketch of the sign-up screen" }),
    ).toBeTruthy();
    expect(screen.getByText("Loading image")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText("Loading image")).toBeNull());
    const picture = container.querySelector("image.canvas-whiteboard__picture");
    expect(picture?.getAttribute("href")).toBe(`data:image/png;base64,${PIXEL}`);
    expect(picture?.getAttribute("preserveAspectRatio")).toBe("xMidYMid meet");
    expect(resolve).toHaveBeenCalledWith("sketch");
    const list = container.querySelector(".canvas-whiteboard__outline");
    expect(list?.textContent).toContain("Image: A sketch of the sign-up screen");
    // A picture draws below the connectors and notes, so it never covers one.
    const drawnOrder = [
      ...container.querySelectorAll(".canvas-whiteboard__item, .canvas-whiteboard__connector"),
    ].map((element) => element.getAttribute("data-item-id") ?? "connector");
    expect(drawnOrder).toEqual(["screen", "connector", "start"]);
  });

  it("says of a picture that is still to come from another computer that it is not here yet", async () => {
    const { sketch, board } = picturedBoard();
    const resolve: DesignAssetRuntime["resolve"] = async () => [
      { assetId: "image" as never, status: "unavailable", reason: "missing", onItsWay: true },
    ];
    render(<WhiteboardBlock assetRuntime={{ resolve }} block={board} images={[sketch]} />);
    expect(await screen.findByText("Image not here yet")).toBeInTheDocument();
  });

  it("frames a picture it cannot draw as unavailable, and offers only to take it off the board", async () => {
    const user = userEvent.setup();
    const { onUpdateBlock, runtime } = editing();
    const { sketch, board } = picturedBoard();
    render(<WhiteboardBlock block={board} editRuntime={runtime} images={[sketch]} />);

    expect(screen.getByText("Image unavailable")).toBeInTheDocument();
    fireEvent.pointerDown(
      screen.getByRole("button", { name: "Image: A sketch of the sign-up screen" }),
      { button: 0, pointerId: 1 },
    );
    expect(screen.queryByLabelText("Words")).not.toBeInTheDocument();
    const panel = screen.getByRole("group", { name: "Image: A sketch of the sign-up screen" });
    await user.click(within(panel).getByRole("button", { name: "Remove from board" }));
    const removed = savedBoard(onUpdateBlock);
    expect(itemAt(removed, "screen")).toBeUndefined();
    expect(itemAt(removed, "start")).toBeDefined();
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
    expect(screen.queryByRole("button", { name: "Edit words" })).not.toBeInTheDocument();
    fireEvent.doubleClick(screen.getByRole("button", { name: "Note: Draft the sample Project" }));
    expect(screen.queryByLabelText("Words")).not.toBeInTheDocument();
  });

  it("starts empty on the starter's note, and keeps its hint when nothing is written", async () => {
    const user = userEvent.setup();
    const { onUpdateBlock, runtime } = editing();
    const board = decodeCanvasBlock({
      blockId: "board",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "whiteboard",
      items: [{ itemId: "first-note", type: "note", text: CANVAS_BOARD_STARTER_TEXT, x: 0, y: 0 }],
    });
    if (board.kind !== "whiteboard") throw new Error("Expected a whiteboard.");
    render(<WhiteboardBlock block={board} editRuntime={runtime} />);

    const note = screen.getByRole("button", { name: `Note: ${CANVAS_BOARD_STARTER_TEXT}` });
    await user.dblClick(note);
    const words = screen.getByLabelText("Words");
    expect(words).toHaveValue("");
    expect(words).toHaveAttribute("placeholder", CANVAS_BOARD_STARTER_TEXT);
    fireEvent.blur(words);
    expect(onUpdateBlock).not.toHaveBeenCalled();

    await user.dblClick(note);
    await user.type(screen.getByLabelText("Words"), "Book the hall");
    fireEvent.blur(screen.getByLabelText("Words"));
    expect(savedBoard(onUpdateBlock).items[0]).toMatchObject({ text: "Book the hall" });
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

  it("writes a note's words on the note, keeps them on leaving it, and drops them on Escape", async () => {
    const user = userEvent.setup();
    const { onUpdateBlock, runtime } = editing();
    render(<WhiteboardBlock block={onboardingWorkshopWhiteboardExample()} editRuntime={runtime} />);

    const note = screen.getByRole("button", { name: "Note: Draft the sample Project" });
    // The keyboard opens the words, and Escape leaves them as they were.
    note.focus();
    await user.keyboard("{Enter}");
    expect(screen.getByLabelText("Words")).toHaveFocus();
    await user.keyboard("Never mind{Escape}");
    expect(screen.queryByLabelText("Words")).not.toBeInTheDocument();
    expect(note).toHaveFocus();
    expect(onUpdateBlock).not.toHaveBeenCalled();

    await user.dblClick(note);
    const words = screen.getByLabelText("Words");
    expect(words.closest("svg")).not.toBeNull();
    await user.clear(words);
    await user.type(words, "Draft two sample Projects");
    expect(onUpdateBlock).not.toHaveBeenCalled();
    await user.tab();

    // One edit for the whole change, however many keys it took.
    expect(onUpdateBlock).toHaveBeenCalledOnce();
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
    await user.click(screen.getByRole("button", { name: "Remove from board" }));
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
