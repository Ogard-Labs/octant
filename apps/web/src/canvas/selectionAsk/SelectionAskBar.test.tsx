import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  decodeCanvasBlock,
  decodeCanvasBlockId,
  type CanvasDeckBlock,
} from "@octant/contracts/canvas";
import { describe, expect, it, vi } from "vitest";
import { DeckBlock } from "../blocks/DeckBlock";
import { canvasFixture } from "../test-fixtures";
import {
  CANVAS_SELECTION_STALE_MESSAGE,
  CanvasSelectionAskContext,
  CanvasSelectionAttemptsContext,
  CanvasSelectionShownContext,
  createCanvasSelectionAttempts,
  type CanvasSelectionAsk,
} from "./canvasSelectionAsk";
import { SelectionAskBar } from "./SelectionAskBar";

const passage = {
  kind: "text" as const,
  blockId: decodeCanvasBlockId("intro"),
  quote: "We grew fast.",
};

function renderBar(ask: CanvasSelectionAsk | undefined) {
  return render(
    <CanvasSelectionAskContext.Provider value={ask}>
      <SelectionAskBar part={passage} />
    </CanvasSelectionAskContext.Provider>,
  );
}

describe("the bar on a selection", () => {
  it("shows nothing where the Canvas tab cannot send a turn", () => {
    renderBar(undefined);
    expect(screen.queryByRole("toolbar")).not.toBeInTheDocument();
  });

  it("sends a quick action about the selection as it stands", async () => {
    const user = userEvent.setup();
    const ask = vi.fn<CanvasSelectionAsk>(async () => ({ status: "sent" }));
    renderBar(ask);
    const bar = screen.getByRole("toolbar", { name: "Ask the agent about the selected text" });
    expect(bar).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Shorten" }));
    expect(ask).toHaveBeenCalledWith(
      passage,
      "Shorten this passage, keeping what it says.",
      expect.any(String),
    );
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Sent to the thread. The agent answers there.",
    );
  });

  it("starts the prompt for Translate, sends it with Enter, and closes it with Escape", async () => {
    const user = userEvent.setup();
    const ask = vi.fn<CanvasSelectionAsk>(async () => ({ status: "sent" }));
    renderBar(ask);
    await user.click(screen.getByRole("button", { name: "Translate…" }));
    const input = screen.getByRole("textbox", { name: "Ask the agent about the selected text" });
    await waitFor(() => expect(input).toHaveFocus());
    expect(input).toHaveValue("Translate this passage into ");
    await user.keyboard("Norwegian{Enter}");
    expect(ask).toHaveBeenCalledWith(
      passage,
      "Translate this passage into Norwegian",
      expect.any(String),
    );

    await user.click(screen.getByRole("button", { name: "Ask…" }));
    expect(screen.getByRole("button", { name: "Ask…" })).toHaveAttribute("aria-expanded", "true");
    await user.keyboard("{Escape}");
    expect(
      screen.queryByRole("textbox", { name: "Ask the agent about the selected text" }),
    ).not.toBeInTheDocument();
  });

  it("says why the thread did not take it", async () => {
    const user = userEvent.setup();
    renderBar(async () => ({
      status: "refused",
      message: "The thread's queue changed. Try again.",
    }));
    await user.click(screen.getByRole("button", { name: "Rewrite" }));
    expect(await screen.findByRole("status")).toHaveTextContent(
      "The thread's queue changed. Try again.",
    );
  });

  it("asks again with the same key when an answer never came, and with a new one once sent", async () => {
    const user = userEvent.setup();
    const answers: Array<Awaited<ReturnType<CanvasSelectionAsk>>> = [
      { status: "refused", message: "This computer did not confirm the message." },
      { status: "sent" },
      { status: "sent" },
    ];
    const ask = vi.fn<CanvasSelectionAsk>(
      async () => answers.shift() ?? { status: "refused", message: "No answer." },
    );
    renderBar(ask);
    const press = async (name: string) => {
      await user.click(screen.getByRole("button", { name }));
      await waitFor(() => expect(screen.getByRole("button", { name })).toBeEnabled());
    };
    await press("Shorten");
    await press("Shorten");
    await press("Shorten");
    const keys = ask.mock.calls.map(([, , key]) => key);
    expect(keys[0]).toBe(keys[1]);
    expect(keys[2]).not.toBe(keys[1]);

    // Another request about the same selection is a send of its own.
    await press("Rewrite");
    expect(ask.mock.calls[3]?.[2]).not.toBe(keys[2]);
  });

  it("keeps the key for a retry when the bar is drawn again", async () => {
    const user = userEvent.setup();
    const answers: Array<Awaited<ReturnType<CanvasSelectionAsk>>> = [
      { status: "refused", message: "This computer did not confirm the message." },
      { status: "sent" },
      { status: "sent" },
    ];
    const ask = vi.fn<CanvasSelectionAsk>(
      async () => answers.shift() ?? { status: "refused", message: "No answer." },
    );
    const attempts = createCanvasSelectionAttempts();
    const tab = (drawn: boolean) => (
      <CanvasSelectionAskContext.Provider value={ask}>
        <CanvasSelectionAttemptsContext.Provider value={attempts}>
          {drawn ? <SelectionAskBar part={passage} /> : null}
        </CanvasSelectionAttemptsContext.Provider>
      </CanvasSelectionAskContext.Provider>
    );
    const view = render(tab(true));
    const press = async () => {
      await user.click(screen.getByRole("button", { name: "Shorten" }));
      await waitFor(() => expect(screen.getByRole("button", { name: "Shorten" })).toBeEnabled());
    };
    await press();
    // The selection moves away and comes back, so the bar is drawn anew.
    view.rerender(tab(false));
    view.rerender(tab(true));
    await press();
    view.rerender(tab(false));
    view.rerender(tab(true));
    await press();
    const keys = ask.mock.calls.map(([, , key]) => key);
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[1]);
  });

  it("does not send a selection held before the Canvas followed a newer version, and asks for a new one", async () => {
    const user = userEvent.setup();
    const ask = vi.fn<CanvasSelectionAsk>(async () => ({ status: "sent" }));
    const bar = (shown: number, part = passage) => (
      <CanvasSelectionAskContext.Provider value={ask}>
        <CanvasSelectionShownContext.Provider value={shown}>
          <SelectionAskBar part={part} />
        </CanvasSelectionShownContext.Provider>
      </CanvasSelectionAskContext.Provider>
    );
    const view = render(bar(0));
    await user.click(screen.getByRole("button", { name: "Ask…" }));
    await user.keyboard("Make it warmer");
    // The agent's revision arrives while the prompt is open.
    const now = { ...passage, quote: "We grew fast this year." };
    view.rerender(bar(1, now));
    await user.keyboard("{Enter}");
    expect(ask).not.toHaveBeenCalled();
    expect(await screen.findByRole("status")).toHaveTextContent(CANVAS_SELECTION_STALE_MESSAGE);
    const input = screen.getByRole("textbox", { name: "Ask the agent about the selected text" });
    expect(input).toHaveValue("Make it warmer");

    // The words stay, and the next send asks about what is selected now.
    await user.click(input);
    await user.keyboard("{Enter}");
    expect(ask).toHaveBeenCalledExactlyOnceWith(now, "Make it warmer", expect.any(String));
  });

  it("asks about one of a deck's slides from its row", async () => {
    const user = userEvent.setup();
    const base = { schemaVersion: canvasFixture.schemaVersion };
    const chart = decodeCanvasBlock({
      ...base,
      blockId: "signups",
      kind: "chart",
      chartType: "line",
      series: [{ seriesId: "s", label: "Signups", points: [{ x: "Q1", y: 3 }] }],
    });
    const revenue = decodeCanvasBlock({
      ...base,
      blockId: "revenue",
      kind: "metric",
      label: "Revenue",
      value: 12,
    });
    // A deck holds two slides at the least.
    const decoded = decodeCanvasBlock({
      ...base,
      blockId: "deck",
      kind: "deck",
      title: "Launch deck",
      slides: [
        { slideId: "a", blockId: "signups" },
        { slideId: "b", blockId: "revenue" },
      ],
    });
    if (decoded.kind !== "deck") throw new Error("expected a deck");
    const deck: CanvasDeckBlock = decoded;
    const ask = vi.fn<CanvasSelectionAsk>(async () => ({ status: "sent" }));
    render(
      <CanvasSelectionAskContext.Provider value={ask}>
        <DeckBlock block={deck} blocks={[chart, revenue, deck]} />
      </CanvasSelectionAskContext.Provider>,
    );
    expect(screen.getByRole("button", { name: "Ask the agent about slide 2" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    const open = screen.getByRole("button", { name: "Ask the agent about slide 1" });
    expect(open).toHaveAttribute("aria-expanded", "false");
    await user.click(open);
    expect(open).toHaveAttribute("aria-expanded", "true");
    await user.click(screen.getByRole("button", { name: "Visualize this point" }));
    expect(ask).toHaveBeenCalledWith(
      { kind: "slide", blockId: "deck", slideBlockId: "signups", position: 1, title: "Chart" },
      "Show this slide's point as a chart or a diagram on the same slide.",
      expect.any(String),
    );
  });
});
