import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { decodeCanvasBlock, type CanvasDeckBlock } from "@octant/contracts/canvas";
import { describe, expect, it } from "vitest";
import { CanvasDocument } from "../CanvasDocument";
import { DeckBlock } from "./DeckBlock";
import { canvasFixture } from "../test-fixtures";

const base = { schemaVersion: canvasFixture.schemaVersion };
const chart = decodeCanvasBlock({
  ...base,
  blockId: "signups",
  kind: "chart",
  chartType: "line",
  series: [{ seriesId: "s", label: "Signups", points: [{ x: "Q1", y: 3 }] }],
});
const mockup = decodeCanvasBlock({
  ...base,
  blockId: "screen",
  kind: "mockup",
  device: "phone",
  title: "Search",
  nodes: [{ nodeId: "window", component: "window", label: "Search" }],
});
const decodedDeck = decodeCanvasBlock({
  ...base,
  blockId: "deck",
  kind: "deck",
  title: "Launch deck",
  slides: [
    { slideId: "a", blockId: "screen", notes: "Open with the search." },
    { slideId: "b", blockId: "signups" },
  ],
});
if (decodedDeck.kind !== "deck") throw new Error("expected a deck");
const deck: CanvasDeckBlock = decodedDeck;

describe("deck", () => {
  it("leaves out a deck title that only repeats the document's name", () => {
    const { container, rerender } = render(
      <CanvasDocument
        definition={{ ...canvasFixture, title: "Launch deck", blocks: [chart, mockup, deck] }}
      />,
    );
    const section = () => container.querySelector('[data-block-id="deck"]');
    expect(section()).toHaveAttribute("data-title-repeats", "true");
    rerender(
      <CanvasDocument
        definition={{ ...canvasFixture, title: "Launch deck draft", blocks: [chart, mockup, deck] }}
      />,
    );
    expect(section()).toHaveAttribute("data-title-repeats", "true");
    rerender(
      <CanvasDocument
        definition={{ ...canvasFixture, title: "Quarterly review", blocks: [chart, mockup, deck] }}
      />,
    );
    expect(section()).not.toHaveAttribute("data-title-repeats");
  });

  it("lists its slides with the presenter's notes and never draws a placed block twice", () => {
    render(<CanvasDocument definition={{ ...canvasFixture, blocks: [chart, mockup, deck] }} />);
    const section = screen.getByRole("region", { name: "Launch deck, deck" });
    expect(within(section).getByText("2 slides")).toBeInTheDocument();
    expect(within(section).getByText("Open with the search.")).toBeInTheDocument();
    // A slide with no title of its own is named in words, not by its raw kind.
    expect(within(section).getByText("Chart")).toBeInTheDocument();
    // The deck places its blocks, so the chart and mockup read only here.
    expect(screen.queryAllByRole("region", { name: /Signups/ })).toHaveLength(0);
    // Each slide is a small picture of itself, which no one can reach.
    const pictures = section.querySelectorAll(".canvas-deck__thumb");
    expect(pictures).toHaveLength(2);
    for (const picture of pictures) {
      expect(picture).toHaveAttribute("aria-hidden", "true");
      expect(picture).toHaveAttribute("inert");
      expect(picture.childElementCount).toBe(1);
    }
  });

  it("presents the slides across blocks and moves with the arrows", async () => {
    const user = userEvent.setup();
    render(<CanvasDocument definition={{ ...canvasFixture, blocks: [chart, mockup, deck] }} />);
    await user.click(screen.getByRole("button", { name: /Present/ }));
    const player = screen.getByRole("dialog", { name: "Presenting Launch deck" });
    expect(within(player).getByText("1 / 2")).toBeInTheDocument();
    expect(within(player).getByRole("tree", { name: "Search" })).toBeInTheDocument();
    // The first slide's notes, once the presenter turns them on.
    await user.click(screen.getByRole("button", { name: "Notes" }));
    expect(within(player).getByText("Open with the search.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Next slide" }));
    expect(within(player).getByText("2 / 2")).toBeInTheDocument();
    // The second slide is the data block, drawn as itself.
    expect(within(player).getByText("Signups")).toBeInTheDocument();
  });
});

describe("deck named by its document", () => {
  it("names Present after the document when the deck's title is that name cut short", async () => {
    const user = userEvent.setup();
    render(
      <CanvasDocument
        definition={{
          ...canvasFixture,
          title: "Launch deck review",
          blocks: [chart, mockup, deck],
        }}
      />,
    );
    await user.click(screen.getByRole("button", { name: /Present/ }));
    const player = screen.getByRole("dialog", { name: "Presenting Launch deck review" });
    expect(within(player).getByText("Launch deck review")).toBeInTheDocument();
  });
});

describe("deck keys and edges", () => {
  it("moves with the arrow keys inside the player", async () => {
    const user = userEvent.setup();
    render(<CanvasDocument definition={{ ...canvasFixture, blocks: [chart, mockup, deck] }} />);
    await user.click(screen.getByRole("button", { name: /Present/ }));
    const player = screen.getByRole("dialog", { name: "Presenting Launch deck" });
    await user.click(within(player).getByRole("button", { name: "Next slide" }));
    expect(within(player).getByText("2 / 2")).toBeInTheDocument();
    await user.keyboard("{ArrowLeft}");
    expect(within(player).getByText("1 / 2")).toBeInTheDocument();
  });

  it("moves on ArrowRight as soon as Present opens, though the pane around it reads arrows", async () => {
    const user = userEvent.setup();
    const paneKeys = (event: {
      key: string;
      preventDefault: () => void;
      stopPropagation: () => void;
    }) => {
      if (event.key.startsWith("Arrow")) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    render(
      <div onKeyDown={paneKeys}>
        <CanvasDocument definition={{ ...canvasFixture, blocks: [chart, mockup, deck] }} />
      </div>,
    );
    await user.click(screen.getByRole("button", { name: /Present/ }));
    const player = screen.getByRole("dialog", { name: "Presenting Launch deck" });
    await user.keyboard("{ArrowRight}");
    expect(within(player).getByText("2 / 2")).toBeInTheDocument();
  });

  it("leaves the arrows to a field the presenter is typing in", async () => {
    const user = userEvent.setup();
    render(
      <>
        <input aria-label="Search the page" />
        <CanvasDocument definition={{ ...canvasFixture, blocks: [chart, mockup, deck] }} />
      </>,
    );
    await user.click(screen.getByRole("button", { name: /Present/ }));
    const player = screen.getByRole("dialog", { name: "Presenting Launch deck" });
    const field = screen.getByRole("textbox", { name: "Search the page", hidden: true });
    // The key goes to the field itself. Focusing the field and then typing
    // left the outcome to whether the open player had taken focus back yet:
    // under Node 26 it sometimes had, and the slide moved to "2 / 2".
    fireEvent.keyDown(field, { key: "ArrowRight" });
    expect(within(player).getByText("1 / 2")).toBeInTheDocument();
  });

  it("offers no Present for a deck whose slides name no block it can find", () => {
    // A snapshot can carry a deck without the blocks it names; the player
    // would otherwise read "1 / 0" over an empty stage.
    render(<DeckBlock block={deck} blocks={[]} />);
    expect(screen.getByText("0 slides")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Present/ })).toBeDisabled();
  });
});

describe("deck slide variants", () => {
  it("names the variant each slide shows and presents that variant, not the first", async () => {
    const user = userEvent.setup();
    const variants = decodeCanvasBlock({
      ...base,
      blockId: "screen",
      kind: "mockup",
      device: "phone",
      title: "Search",
      variants: [
        { variantId: "loaded", label: "Loaded" },
        { variantId: "empty", label: "Empty" },
      ],
      nodes: [
        { nodeId: "w", component: "window", label: "Search", variantId: "loaded" },
        { nodeId: "w-empty", component: "window", label: "Search", variantId: "empty" },
      ],
    });
    const variantDeck = decodeCanvasBlock({
      ...base,
      blockId: "deck",
      kind: "deck",
      title: "Launch deck",
      slides: [
        { slideId: "a", blockId: "screen", variantId: "empty" },
        { slideId: "b", blockId: "chart" },
      ],
    });
    if (variantDeck.kind !== "deck") throw new Error("expected a deck");
    render(
      <CanvasDocument definition={{ ...canvasFixture, blocks: [variants, chart, variantDeck] }} />,
    );
    // The list names the variant the slide shows, not just the block's title.
    expect(screen.getByText("Search — Empty")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Present/ }));
    const player = screen.getByRole("dialog", { name: "Presenting Launch deck" });
    // The presented tree is the Empty variant's own nodes.
    expect(within(player).getByRole("tree", { name: "Empty: Search" })).toBeInTheDocument();
  });
});
