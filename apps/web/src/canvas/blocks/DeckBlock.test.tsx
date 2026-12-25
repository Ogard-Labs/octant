import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { decodeCanvasBlock, type CanvasDeckBlock } from "@octant/contracts/canvas";
import { canvasLookDesignSystem } from "@octant/domain/canvas-looks";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BehindSettings } from "../../shell/SettingsStage";
import { CanvasDocument } from "../CanvasDocument";
import { DeckBlock } from "./DeckBlock";
import { DeckSlideView } from "./DeckSlide";
import type { DesignRunRuntime } from "./designRunningFrame";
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
    const player = await screen.findByRole("dialog", { name: "Presenting Launch deck" });
    expect(within(player).getByText("1 / 2")).toBeInTheDocument();
    expect(within(player).getByRole("tree", { name: "Search" })).toBeInTheDocument();
    // The first slide's notes, once the presenter turns them on.
    await user.click(screen.getByRole("button", { name: "Notes" }));
    expect(within(player).getByText("Open with the search.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Next slide" }));
    expect(within(player).getByText("2 / 2")).toBeInTheDocument();
    // The second slide is the data block, drawn as itself and still: a
    // screen reader reads its series and values, with no disclosure to open.
    expect(within(player).getByText("Signups")).toBeInTheDocument();
    expect(within(player).queryByText("View chart data")).toBeNull();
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
    const player = await screen.findByRole("dialog", { name: "Presenting Launch deck review" });
    expect(within(player).getByText("Launch deck review")).toBeInTheDocument();
  });
});

describe("deck keys and edges", () => {
  it("moves with the arrow keys inside the player", async () => {
    const user = userEvent.setup();
    render(<CanvasDocument definition={{ ...canvasFixture, blocks: [chart, mockup, deck] }} />);
    await user.click(screen.getByRole("button", { name: /Present/ }));
    const player = await screen.findByRole("dialog", { name: "Presenting Launch deck" });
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
    const player = await screen.findByRole("dialog", { name: "Presenting Launch deck" });
    await user.keyboard("{ArrowRight}");
    expect(within(player).getByText("2 / 2")).toBeInTheDocument();
  });

  it("leaves the window's keys alone while Settings stands over it, and goes on from its slide", async () => {
    const user = userEvent.setup();
    const view = (covered: boolean) => (
      <BehindSettings covered={covered}>
        <CanvasDocument definition={{ ...canvasFixture, blocks: [chart, mockup, deck] }} />
      </BehindSettings>
    );
    const { rerender } = render(view(false));
    await user.click(screen.getByRole("button", { name: /Present/ }));
    await screen.findByRole("dialog", { name: "Presenting Launch deck" });
    await user.keyboard("{ArrowRight}");
    rerender(view(true));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // Not taken: `fireEvent` answers false for a key something has cancelled.
    expect(fireEvent.keyDown(document.body, { key: "ArrowLeft" })).toBe(true);
    rerender(view(false));
    const player = await screen.findByRole("dialog", { name: "Presenting Launch deck" });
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
    const player = await screen.findByRole("dialog", { name: "Presenting Launch deck" });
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
    const player = await screen.findByRole("dialog", { name: "Presenting Launch deck" });
    // The presented tree is the Empty variant's own nodes.
    expect(within(player).getByRole("tree", { name: "Empty: Search" })).toBeInTheDocument();
  });
});

const dressedDeck = decodeCanvasBlock({
  ...base,
  blockId: "deck",
  kind: "deck",
  title: "Launch deck",
  transition: "fade",
  footer: "Octant",
  slides: [
    {
      slideId: "a",
      blockId: "signups",
      title: "Signups doubled",
      takeaway: "Search drove it.",
      notes: "Pause on the jump.",
      builds: [{ anchor: "s", entrance: "rise" }],
    },
    { slideId: "b", blockId: "screen" },
  ],
});

describe("deck slides in their layout", () => {
  it("draws a typed slide with its title, takeaway, footer, and count, finished, as a thumbnail", () => {
    const { container } = render(
      <CanvasDocument definition={{ ...canvasFixture, blocks: [chart, mockup, dressedDeck] }} />,
    );
    const thumb = container.querySelector(".canvas-deck__thumb");
    expect(thumb).toHaveAttribute("aria-hidden", "true");
    const sheet = thumb?.querySelector(".canvas-deck-slide__sheet");
    expect(sheet).toHaveAttribute("data-layout", "headline");
    expect(sheet?.querySelector("h2")).toHaveTextContent("Signups doubled");
    expect(sheet?.querySelector(".canvas-deck-slide__takeaway")).toHaveTextContent(
      "Search drove it.",
    );
    expect(sheet?.querySelector(".canvas-deck-slide__footer")).toHaveTextContent("Octant");
    // The count is drawn from its label, so the slide's number reads once.
    expect(sheet?.querySelector(".canvas-deck-slide__count")).toHaveAttribute(
      "data-label",
      "1 / 2",
    );
    // A thumbnail shows every build at once.
    expect(thumb?.querySelector("[data-series-id='s']")).not.toBeNull();
    expect(thumb?.querySelector("[data-build-state]")).toBeNull();
    // The list names the slide by its own title.
    expect(screen.getByText("Signups doubled", { selector: ".canvas-deck__label" })).toBeVisible();
  });
});

/** Anything a person could operate or tab to; a link in text is content. */
const CONTROLS =
  "button, input, select, textarea, summary, details, [tabindex], [role='toolbar'], [role='region']";

const regions = decodeCanvasBlock({
  ...base,
  blockId: "regions",
  kind: "table",
  columns: [
    { id: "region", label: "Region", type: "text" },
    { id: "volume", label: "Volume", type: "number" },
  ],
  rows: [
    ["North", 182],
    ["South", 239],
  ],
});
const tableDeck = decodeCanvasBlock({
  ...base,
  blockId: "deck",
  kind: "deck",
  title: "Launch deck",
  slides: [
    { slideId: "a", blockId: "regions", title: "South leads", layout: "split", notes: "Say why." },
    { slideId: "b", blockId: "signups", title: "Signups doubled" },
  ],
});

describe("deck slides drawn still", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("draws a table slide with no filter, grouping, columns, or focus stop, listed and presented", async () => {
    const user = userEvent.setup();
    const audience = {
      document: document.implementation.createHTMLDocument("audience"),
      innerWidth: 1280,
      innerHeight: 720,
      closed: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      close: vi.fn(),
    };
    vi.spyOn(window, "open").mockReturnValue(audience as unknown as Window);
    const { container } = render(
      <CanvasDocument definition={{ ...canvasFixture, blocks: [chart, regions, tableDeck] }} />,
    );
    const thumbs = container.querySelectorAll(".canvas-deck__thumb");
    expect(thumbs).toHaveLength(2);
    expect(thumbs[0]?.textContent).toContain("South");
    for (const thumb of thumbs) expect(thumb.querySelectorAll(CONTROLS)).toHaveLength(0);

    await user.click(screen.getByRole("button", { name: /Present/ }));
    const player = await screen.findByRole("dialog", { name: "Presenting Launch deck" });
    const stage = player.querySelector(".canvas-deck-player__slide");
    expect(stage?.textContent).toContain("South");
    expect(stage?.querySelectorAll(CONTROLS)).toHaveLength(0);

    // The audience's slide and the presenter's next slide are still too.
    await user.click(within(player).getByRole("button", { name: "Presenter view" }));
    const shown = audience.document.querySelector(".canvas-deck-audience");
    expect(shown?.textContent).toContain("South");
    expect(shown?.querySelectorAll(CONTROLS)).toHaveLength(0);
    const next = player.querySelector(".canvas-deck-player__next .canvas-deck-slide");
    expect(next).not.toBeNull();
    expect(next?.querySelectorAll(CONTROLS)).toHaveLength(0);
  });
});

describe("deck builds and transitions", () => {
  afterEach(() => {
    delete document.documentElement.dataset.octantReducedMotion;
  });

  const shownSeries = (player: HTMLElement) =>
    player.querySelector("[data-layer='shown'] [data-series-id='s']");

  it("steps through a slide's builds before the next slide, and back", async () => {
    const user = userEvent.setup();
    render(
      <CanvasDocument definition={{ ...canvasFixture, blocks: [chart, mockup, dressedDeck] }} />,
    );
    await user.click(screen.getByRole("button", { name: /Present/ }));
    const player = await screen.findByRole("dialog", { name: "Presenting Launch deck" });
    expect(within(player).getByText("Build 0 of 1")).toBeInTheDocument();
    expect(shownSeries(player)).toHaveAttribute("data-build-state", "hidden");
    await user.click(within(player).getByRole("button", { name: "Next slide" }));
    // The build arrives in its entrance; the slide stays.
    expect(within(player).getByText("1 / 2")).toBeInTheDocument();
    expect(within(player).getByText("Build 1 of 1")).toBeInTheDocument();
    expect(shownSeries(player)).toHaveAttribute("data-build-state", "entering");
    expect(shownSeries(player)).toHaveAttribute("data-build-entrance", "rise");
    await user.click(within(player).getByRole("button", { name: "Next slide" }));
    expect(within(player).getByText("2 / 2")).toBeInTheDocument();
    expect(within(player).queryByText(/^Build /)).toBeNull();
    // Previous shows the slide before as it was left: finished.
    await user.click(within(player).getByRole("button", { name: "Previous slide" }));
    expect(within(player).getByText("1 / 2")).toBeInTheDocument();
    expect(within(player).getByText("Build 1 of 1")).toBeInTheDocument();
  });

  it("keeps the slide being left as the node that was shown while the transition runs", async () => {
    const user = userEvent.setup();
    render(
      <CanvasDocument definition={{ ...canvasFixture, blocks: [chart, mockup, dressedDeck] }} />,
    );
    await user.click(screen.getByRole("button", { name: /Present/ }));
    const player = await screen.findByRole("dialog", { name: "Presenting Launch deck" });
    await user.keyboard(" ");
    const shown = player.querySelector("[data-layer='shown']");
    expect(shown).not.toBeNull();
    await user.keyboard(" ");
    expect(within(player).getByText("2 / 2")).toBeInTheDocument();
    // The same element, not a new one drawn again from the slide.
    expect(player.querySelector("[data-layer='leaving']")).toBe(shown);
  });

  it("crosses slides in the deck's transition, and cuts under Reduce motion", async () => {
    const user = userEvent.setup();
    const { unmount } = render(
      <CanvasDocument definition={{ ...canvasFixture, blocks: [chart, mockup, dressedDeck] }} />,
    );
    await user.click(screen.getByRole("button", { name: /Present/ }));
    let player = await screen.findByRole("dialog", { name: "Presenting Launch deck" });
    await user.keyboard(" ");
    await user.keyboard(" ");
    expect(within(player).getByText("2 / 2")).toBeInTheDocument();
    const layers = player.querySelector(".canvas-deck-player__layers");
    expect(layers).toHaveAttribute("data-transition", "fade");
    expect(layers).toHaveAttribute("data-direction", "forward");
    // The slide being left is a picture only.
    expect(layers?.querySelector("[data-layer='leaving']")).toHaveAttribute("aria-hidden", "true");
    unmount();

    document.documentElement.dataset.octantReducedMotion = "true";
    render(
      <CanvasDocument definition={{ ...canvasFixture, blocks: [chart, mockup, dressedDeck] }} />,
    );
    await user.click(screen.getByRole("button", { name: /Present/ }));
    player = await screen.findByRole("dialog", { name: "Presenting Launch deck" });
    await user.keyboard(" ");
    await user.keyboard(" ");
    expect(within(player).getByText("2 / 2")).toBeInTheDocument();
    expect(player.querySelector("[data-layer='leaving']")).toBeNull();
    expect(player.querySelector(".canvas-deck-player__layers")).not.toHaveAttribute(
      "data-transition",
    );
  });
});

describe("deck presenter view", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function audienceWindow() {
    const page = document.implementation.createHTMLDocument("audience");
    return {
      document: page,
      innerWidth: 1280,
      innerHeight: 720,
      closed: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      close: vi.fn(),
    };
  }

  it("puts the slide in the audience's window and keeps the next slide, notes, and clock", async () => {
    const user = userEvent.setup();
    const audience = audienceWindow();
    const open = vi.spyOn(window, "open").mockReturnValue(audience as unknown as Window);
    render(
      <CanvasDocument definition={{ ...canvasFixture, blocks: [chart, mockup, dressedDeck] }} />,
    );
    await user.click(screen.getByRole("button", { name: /Present/ }));
    const player = await screen.findByRole("dialog", { name: "Presenting Launch deck" });
    await user.click(within(player).getByRole("button", { name: "Presenter view" }));
    expect(open).toHaveBeenCalledWith("", "octant-present-audience", expect.any(String));
    expect(within(player).getByRole("button", { name: "Presenter view" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    // The audience sees the slide alone, in the window the player drew into.
    // Read as text: the audience's page has no window of its own here.
    const shown = audience.document.querySelector(".canvas-deck-audience .canvas-deck-slide");
    expect(shown?.querySelector("h2")?.textContent).toBe("Signups doubled");
    const presenter = within(player).getByRole("complementary", { name: "Presenter" });
    expect(within(presenter).getByText("Pause on the jump.")).toBeInTheDocument();
    expect(within(presenter).getByText("Elapsed")).toBeInTheDocument();
    expect(within(presenter).getByRole("region", { name: "Next slide" })).toBeInTheDocument();
    // Turning it off closes the audience's window.
    await user.click(within(player).getByRole("button", { name: "Presenter view" }));
    expect(audience.close).toHaveBeenCalled();
  });

  it("dresses only the slides in the deck's look, and leaves its bar, stage and presenter's panel to the app", async () => {
    const user = userEvent.setup();
    const audience = audienceWindow();
    vi.spyOn(window, "open").mockReturnValue(audience as unknown as Window);
    const look = canvasLookDesignSystem("technical", "light");
    render(
      <CanvasDocument
        definition={{
          ...canvasFixture,
          ...(look === undefined ? {} : { designSystem: look }),
          blocks: [chart, mockup, dressedDeck],
        }}
      />,
    );
    await user.click(screen.getByRole("button", { name: /Present/ }));
    const player = await screen.findByRole("dialog", { name: "Presenting Launch deck" });
    // The look's ground under the dark theme's inks left the bar unreadable:
    // what wears the look is the slide frames, and nothing of the app's around them.
    const dressed = () =>
      [...player.querySelectorAll<HTMLElement>("[data-look]")]
        .filter(
          (element) =>
            element.parentElement?.closest(
              ".canvas-deck-player__slide, .canvas-deck-player__next-slide",
            ) == null,
        )
        .map((element) => element.className);
    expect(dressed()).toEqual(["canvas-deck-player__slide"]);
    const slide = player.querySelector<HTMLElement>(".canvas-deck-player__slide");
    expect(slide).toHaveAttribute("data-look", "light");
    expect(slide?.style.colorScheme).toBe("light");
    await user.click(within(player).getByRole("button", { name: "Presenter view" }));
    expect(dressed()).toEqual(["canvas-deck-player__slide", "canvas-deck-player__next-slide"]);
    // The audience's page is another document, so its element is read plainly.
    expect(
      audience.document.querySelector(".canvas-deck-audience")?.getAttribute("data-look"),
    ).toBe("light");
  });

  it("leaves the arrows to a field in the audience's window, though it is another window's element", async () => {
    const user = userEvent.setup();
    const frame = document.createElement("iframe");
    document.body.append(frame);
    const page = frame.contentDocument;
    const view = frame.contentWindow as (Window & typeof globalThis) | null;
    if (page === null || view === null) throw new Error("expected the frame's window");
    const audience = { ...audienceWindow(), document: page };
    vi.spyOn(window, "open").mockReturnValue(audience as unknown as Window);
    render(
      <CanvasDocument definition={{ ...canvasFixture, blocks: [chart, mockup, dressedDeck] }} />,
    );
    await user.click(screen.getByRole("button", { name: /Present/ }));
    const player = await screen.findByRole("dialog", { name: "Presenting Launch deck" });
    await user.click(within(player).getByRole("button", { name: "Presenter view" }));
    const field = page.createElement("input");
    page.body.append(field);
    // The field's element is not this window's `Element`.
    expect(field instanceof Element).toBe(false);
    const press = (target: EventTarget) =>
      act(() => {
        target.dispatchEvent(
          new view.KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }),
        );
      });
    press(field);
    expect(within(player).getByText("Build 0 of 1")).toBeInTheDocument();
    // Pressed on the audience's page itself, the key still moves the deck.
    press(page.body);
    expect(within(player).getByText("Build 1 of 1")).toBeInTheDocument();
    frame.remove();
  });

  it("says so when the audience's window cannot open", async () => {
    const user = userEvent.setup();
    vi.spyOn(window, "open").mockReturnValue(null);
    render(
      <CanvasDocument definition={{ ...canvasFixture, blocks: [chart, mockup, dressedDeck] }} />,
    );
    await user.click(screen.getByRole("button", { name: /Present/ }));
    const player = await screen.findByRole("dialog", { name: "Presenting Launch deck" });
    await user.click(within(player).getByRole("button", { name: "Presenter view" }));
    expect(within(player).getByRole("status")).toHaveTextContent(
      "The audience window could not open.",
    );
  });
});

describe("deck interactive slides", () => {
  const PAGE = `http://127.0.0.1:3773/api/canvas/design-page?ticket=${"a".repeat(43)}`;
  const orbit = decodeCanvasBlock({
    ...base,
    blockId: "orbit",
    kind: "design",
    title: "Orbit",
    size: "slide",
    runsScript: true,
    frames: [
      {
        frameId: "scene",
        title: "Scene",
        html: '<p id="count">0</p><script>document.body.dataset.ready = "yes";</script>',
      },
    ],
  });
  const talk = decodeCanvasBlock({
    ...base,
    blockId: "talk",
    kind: "deck",
    title: "Talk",
    slides: [
      { slideId: "a", blockId: "orbit", frameId: "scene" },
      { slideId: "b", blockId: "signups" },
    ],
  });

  function runRuntime(fields: Partial<DesignRunRuntime> = {}) {
    const start = vi.fn<DesignRunRuntime["start"]>(async () => ({ kind: "ready", url: PAGE }));
    const runtime: DesignRunRuntime = {
      start,
      contained: false,
      drawnIn: "frame",
      runsOnOpen: false,
      ...fields,
    };
    return { start, runtime };
  }

  const runningPages = (player: HTMLElement) =>
    player.querySelectorAll("iframe[sandbox='allow-scripts']");

  it("shows the slide's still until Run, runs only the slide on screen, and stops", async () => {
    const user = userEvent.setup();
    const { start, runtime } = runRuntime();
    render(
      <CanvasDocument
        definition={{ ...canvasFixture, blocks: [orbit, chart, talk] }}
        designRunRuntime={runtime}
      />,
    );
    // The deck's own list never runs a page.
    expect(start).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: /Present/ }));
    const player = await screen.findByRole("dialog", { name: "Presenting Talk" });
    expect(start).not.toHaveBeenCalled();
    expect(runningPages(player)).toHaveLength(0);
    // In a browser the presenter is told what Run lets the page do.
    expect(within(player).getByRole("status")).toHaveTextContent(
      "In a browser, a running slide is not network-contained",
    );

    await user.click(within(player).getByRole("button", { name: "Run" }));
    await waitFor(() => expect(runningPages(player)).toHaveLength(1));
    expect(start).toHaveBeenCalledWith("orbit", "scene");
    expect(within(player).getByText("Running")).toBeInTheDocument();

    // Leaving the slide stops its page; the next slide is drawn as itself.
    await user.click(within(player).getByRole("button", { name: "Next slide" }));
    expect(runningPages(player)).toHaveLength(0);
    expect(within(player).queryByText("Running")).toBeNull();
    // Coming back runs it again, since Run is still chosen.
    await user.click(within(player).getByRole("button", { name: "Previous slide" }));
    await waitFor(() => expect(runningPages(player)).toHaveLength(1));
    expect(start).toHaveBeenCalledTimes(2);

    // Stop returns the slide to its still and hands the keyboard to Run.
    await user.click(within(player).getByRole("button", { name: "Stop" }));
    expect(runningPages(player)).toHaveLength(0);
    expect(within(player).getByRole("button", { name: "Run" })).toHaveFocus();
    expect(start).toHaveBeenCalledTimes(2);
  });

  it("says why a slide could not run, and keeps its still", async () => {
    const user = userEvent.setup();
    const { runtime } = runRuntime({
      start: async () => ({ kind: "refused", reason: "This computer does not run prototypes." }),
    });
    render(
      <CanvasDocument
        definition={{ ...canvasFixture, blocks: [orbit, chart, talk] }}
        designRunRuntime={runtime}
      />,
    );
    await user.click(screen.getByRole("button", { name: /Present/ }));
    const player = await screen.findByRole("dialog", { name: "Presenting Talk" });
    await user.click(within(player).getByRole("button", { name: "Run" }));
    expect(
      await within(player).findByText(/This computer does not run prototypes\./),
    ).toBeInTheDocument();
    expect(runningPages(player)).toHaveLength(0);
    expect(within(player).getByRole("button", { name: "Run" })).toBeInTheDocument();
  });

  it("names a running slide's still by the slide it shows", async () => {
    if (talk.kind !== "deck") throw new Error("expected a deck");
    const [first] = talk.slides;
    if (first === undefined) throw new Error("expected a slide");
    const slideStill = vi.fn(async () => "blob:still");
    render(
      <DeckSlideView
        count={2}
        deck={talk}
        designAssetRuntime={{ resolve: async () => undefined, slideStill }}
        entry={{ slide: first, block: orbit }}
        position={1}
        width={480}
      />,
    );
    expect(
      await screen.findByRole("img", { name: "Orbit — Scene, before it runs" }),
    ).toHaveAttribute("src", "blob:still");
    expect(slideStill).toHaveBeenCalledWith("talk", "a");
  });

  it("offers no Run without a way to run pages", async () => {
    const user = userEvent.setup();
    render(<CanvasDocument definition={{ ...canvasFixture, blocks: [orbit, chart, talk] }} />);
    await user.click(screen.getByRole("button", { name: /Present/ }));
    const player = await screen.findByRole("dialog", { name: "Presenting Talk" });
    expect(within(player).queryByRole("button", { name: "Run" })).toBeNull();
    expect(runningPages(player)).toHaveLength(0);
  });
});

describe("deck interactive slides asked for Present's steps", () => {
  const PAGE = `http://127.0.0.1:3773/api/canvas/design-page?ticket=${"b".repeat(43)}`;
  const CHANNEL = "octant-design-frame@1";
  const orbit = decodeCanvasBlock({
    ...base,
    blockId: "orbit",
    kind: "design",
    title: "Orbit",
    size: "slide",
    runsScript: true,
    frames: [{ frameId: "scene", title: "Scene", html: "<p>Orbit</p><script>void 0;</script>" }],
  });
  const talk = decodeCanvasBlock({
    ...base,
    blockId: "talk",
    kind: "deck",
    title: "Talk",
    slides: [
      { slideId: "a", blockId: "orbit", frameId: "scene" },
      { slideId: "b", blockId: "signups" },
    ],
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    delete (window as { octantHost?: unknown }).octantHost;
  });

  function runtimeIn(drawnIn: DesignRunRuntime["drawnIn"]): DesignRunRuntime {
    return {
      start: async () => ({ kind: "ready", url: PAGE }),
      contained: drawnIn === "desktop-surface",
      drawnIn,
      runsOnOpen: false,
    };
  }

  const runningPages = (player: HTMLElement) =>
    player.querySelectorAll("iframe[sandbox='allow-scripts']");

  /** A message the running page in a frame posts to the window that holds it. */
  function fromFrame(holder: Window, frame: HTMLIFrameElement, data: Record<string, unknown>) {
    const Message = (holder as Window & typeof globalThis).MessageEvent;
    act(() => {
      holder.dispatchEvent(
        new Message("message", {
          data: { channel: CHANNEL, ...data },
          origin: "null",
          source: frame.contentWindow,
        }),
      );
    });
  }

  /** Present open on the running slide, its page drawn in a frame of this window. */
  async function runningInFrame() {
    const user = userEvent.setup();
    render(
      <CanvasDocument
        definition={{ ...canvasFixture, blocks: [orbit, chart, talk] }}
        designRunRuntime={runtimeIn("frame")}
      />,
    );
    await user.click(screen.getByRole("button", { name: /Present/ }));
    const player = await screen.findByRole("dialog", { name: "Presenting Talk" });
    await user.click(within(player).getByRole("button", { name: "Run" }));
    const frame = await waitFor(() => {
      const found = player.querySelector<HTMLIFrameElement>("iframe[sandbox='allow-scripts']");
      if (found === null || found.contentWindow === null) throw new Error("not running yet");
      return found;
    });
    const page = frame.contentWindow;
    if (page === null) throw new Error("expected the page's window");
    const asked: Array<{ readonly step: unknown; readonly id: number }> = [];
    vi.spyOn(page, "postMessage").mockImplementation((message: unknown) => {
      const sent = message as {
        readonly type?: unknown;
        readonly step: unknown;
        readonly id: number;
      };
      if (sent.type === "step") asked.push(sent);
    });
    return { user, player, frame, asked };
  }

  it("offers the running slide Next first, and moves the deck only when the page did not use it", async () => {
    const { user, player, frame, asked } = await runningInFrame();
    fromFrame(window, frame, { type: "heartbeat" });
    // On the first slide Previous is offered too while it runs: the page may
    // have a step to take back.
    expect(within(player).getByRole("button", { name: "Previous slide" })).toBeEnabled();

    fireEvent.keyDown(player, { key: "ArrowRight" });
    await waitFor(() => expect(asked).toHaveLength(1));
    expect(asked[0]).toEqual({ channel: CHANNEL, type: "step", step: "next", id: asked[0]?.id });
    // The page used it: the deck stays on the slide.
    fromFrame(window, frame, { type: "step-result", id: asked[0]?.id, used: true });
    await act(async () => {
      await Promise.resolve();
    });
    expect(within(player).getByText("1 / 2")).toBeInTheDocument();
    expect(runningPages(player)).toHaveLength(1);

    // Next asks again; the page had nothing more, so the deck moves.
    await user.click(within(player).getByRole("button", { name: "Next slide" }));
    await waitFor(() => expect(asked).toHaveLength(2));
    expect(asked[1]).toMatchObject({ step: "next" });
    expect(asked[1]?.id).not.toBe(asked[0]?.id);
    fromFrame(window, frame, { type: "step-result", id: asked[1]?.id, used: false });
    await waitFor(() => expect(within(player).getByText("2 / 2")).toBeInTheDocument());
    expect(runningPages(player)).toHaveLength(0);
  });

  it("moves the deck when the running slide does not answer in time, and reads no answer to another question", async () => {
    const { player, frame, asked } = await runningInFrame();
    fromFrame(window, frame, { type: "heartbeat" });
    fireEvent.keyDown(player, { key: "ArrowLeft" });
    await waitFor(() => expect(asked).toHaveLength(1));
    expect(asked[0]).toMatchObject({ step: "previous" });
    fireEvent.keyDown(player, { key: "ArrowRight" });
    // An answer under an id Present never asked is not an answer.
    fromFrame(window, frame, { type: "step-result", id: 9_999, used: true });
    // Unanswered, Previous does nothing on the first slide and Next moves on.
    await waitFor(() => expect(within(player).getByText("2 / 2")).toBeInTheDocument(), {
      timeout: 3_000,
    });
    expect(asked).toHaveLength(2);
  });

  it("moves the deck at once for a slide in the audience's window, which hears the page but cannot ask it", async () => {
    const user = userEvent.setup();
    const holder = document.createElement("iframe");
    document.body.append(holder);
    const page = holder.contentDocument;
    const view = holder.contentWindow as (Window & typeof globalThis) | null;
    if (page === null || view === null) throw new Error("expected the audience's window");
    const audience = {
      document: page,
      innerWidth: 1280,
      innerHeight: 720,
      closed: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      close: vi.fn(),
    };
    vi.spyOn(window, "open").mockReturnValue(audience as unknown as Window);
    render(
      <CanvasDocument
        definition={{ ...canvasFixture, blocks: [orbit, chart, talk] }}
        designRunRuntime={runtimeIn("frame")}
      />,
    );
    await user.click(screen.getByRole("button", { name: /Present/ }));
    const player = await screen.findByRole("dialog", { name: "Presenting Talk" });
    await user.click(within(player).getByRole("button", { name: "Presenter view" }));
    vi.useFakeTimers();
    fireEvent.click(within(player).getByRole("button", { name: "Run" }));
    await act(async () => {
      for (let tick = 0; tick < 8; tick += 1) await Promise.resolve();
    });
    const slide = page.querySelector<HTMLIFrameElement>("iframe[sandbox='allow-scripts']");
    if (slide === null || slide.contentWindow === null) throw new Error("expected the slide");
    expect(runningPages(player)).toHaveLength(0);
    // The page's messages are read in the audience's window, where its frame
    // is: it beats there past the first allowance and keeps running.
    for (let passed = 0; passed < 12_000; passed += 1_000) {
      fromFrame(view, slide, { type: "heartbeat" });
      act(() => vi.advanceTimersByTime(1_000));
    }
    expect(page.querySelector("iframe[sandbox='allow-scripts']")).toBe(slide);
    const asked = vi.spyOn(slide.contentWindow, "postMessage");
    fireEvent.keyDown(player, { key: "ArrowRight" });
    expect(within(player).getByText("2 / 2")).toBeInTheDocument();
    expect(asked).not.toHaveBeenCalled();
    holder.remove();
  });

  it("leaves a running slide on the desktop the keys it has focus for, and asks it when it has not", async () => {
    const listeners = new Set<(event: unknown) => void>();
    const inputs: Array<Record<string, unknown>> = [];
    const opened: Array<string> = [];
    (window as { octantHost?: unknown }).octantHost = {
      prepareCanvasPrototypeSurface: async () => ({ status: "ready" }),
      openCanvasPrototype: async (request: { readonly surfaceId: string }) => {
        opened.push(request.surfaceId);
        return { status: "open" };
      },
      subscribeCanvasPrototypeEvents: (listener: (event: unknown) => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      sendCanvasPrototypeInput: async (_surfaceId: string, input: Record<string, unknown>) => {
        inputs.push(input);
      },
      resizeCanvasPrototype: async () => undefined,
      acknowledgeCanvasPrototypeFrame: async () => undefined,
      closeCanvasPrototype: async () => undefined,
      setProviderCredential: () => undefined,
      providerCredentialStatus: () => undefined,
      clearProviderCredential: () => undefined,
      listProviderApiKeys: () => undefined,
      addProviderApiKey: () => undefined,
      renameProviderApiKey: () => undefined,
      replaceProviderApiKey: () => undefined,
      removeProviderApiKey: () => undefined,
      setActiveProviderApiKey: () => undefined,
      moveProviderApiKey: () => undefined,
    };
    const fromHost = (payload: Record<string, unknown>) =>
      act(() => {
        for (const listener of listeners) {
          listener({
            kind: "bridge",
            surfaceId: opened.at(-1),
            payload: { channel: CHANNEL, ...payload },
          });
        }
      });
    const user = userEvent.setup();
    render(
      <CanvasDocument
        definition={{ ...canvasFixture, blocks: [orbit, chart, talk] }}
        designRunRuntime={runtimeIn("desktop-surface")}
      />,
    );
    await user.click(screen.getByRole("button", { name: /Present/ }));
    const player = await screen.findByRole("dialog", { name: "Presenting Talk" });
    await user.click(within(player).getByRole("button", { name: "Run" }));
    const surface = await within(player).findByRole("application");
    await waitFor(() => expect(opened).toHaveLength(1));
    fromHost({ type: "heartbeat" });

    // Clicked into, the slide keeps the arrows and Space: they go to its page.
    act(() => surface.focus());
    fireEvent.keyDown(surface, { key: "ArrowRight" });
    fireEvent.keyDown(surface, { key: " " });
    expect(within(player).getByText("1 / 2")).toBeInTheDocument();
    expect(inputs.filter((input) => input.type === "keyDown")).toHaveLength(2);
    expect(inputs.some((input) => input.type === "step")).toBe(false);

    // Elsewhere in Present the arrow asks the page first, then moves the deck.
    act(() => within(player).getByRole("button", { name: "Stop" }).focus());
    fireEvent.keyDown(document.activeElement ?? player, { key: "ArrowRight" });
    await waitFor(() => expect(inputs.filter((input) => input.type === "step")).toHaveLength(1));
    const question = inputs.find((input) => input.type === "step");
    expect(question).toEqual({ type: "step", step: "next", id: question?.id });
    fromHost({ type: "step-result", id: question?.id, used: false });
    await waitFor(() => expect(within(player).getByText("2 / 2")).toBeInTheDocument());
  });
});

describe("deck slides copied as pictures", () => {
  const original = Object.getOwnPropertyDescriptor(navigator, "clipboard");

  /** The clipboard's picture item, which holds the picture while it is drawn. */
  class PictureItem {
    readonly items: Readonly<Record<string, Promise<Blob>>>;
    constructor(items: Readonly<Record<string, Promise<Blob>>>) {
      this.items = items;
    }
  }

  /** A clipboard that, as a browser's does, takes the picture once it arrives. */
  function clipboard() {
    const write = vi.fn(async (items: ReadonlyArray<PictureItem>) => {
      await items[0]?.items["image/png"];
    });
    vi.stubGlobal("ClipboardItem", PictureItem);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { write } });
    return write;
  }

  afterEach(() => {
    vi.unstubAllGlobals();
    if (original === undefined) Reflect.deleteProperty(navigator, "clipboard");
    else Object.defineProperty(navigator, "clipboard", original);
  });

  it("copies a slide as the picture the host draws of it, handed over within the click", async () => {
    const write = clipboard();
    const picture = new Blob(["png"], { type: "image/png" });
    const slidePicture = vi.fn().mockResolvedValue(picture);
    render(
      <CanvasDocument
        definition={{ ...canvasFixture, blocks: [chart, mockup, deck] }}
        designAssetRuntime={{ resolve: async () => undefined, slidePicture }}
      />,
    );
    // Each slide offers its own copy, named for the slide it copies.
    expect(screen.getAllByRole("button", { name: /^Copy as PNG, slide \d/ })).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: /^Copy as PNG, slide 2/ }));
    expect(await screen.findByRole("button", { name: /^Copied, slide 2/ })).toBeInTheDocument();
    expect(slidePicture).toHaveBeenCalledWith("deck", "b");
    expect(write).toHaveBeenCalledTimes(1);
    await expect(write.mock.calls[0]?.[0][0]?.items["image/png"]).resolves.toBe(picture);
  });

  it("says Not copied when the host cannot draw the slide", async () => {
    clipboard();
    const slidePicture = vi.fn().mockRejectedValue(new Error("This computer has no browser."));
    render(
      <CanvasDocument
        definition={{ ...canvasFixture, blocks: [chart, mockup, deck] }}
        designAssetRuntime={{ resolve: async () => undefined, slidePicture }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /^Copy as PNG, slide 1/ }));
    expect(await screen.findByRole("button", { name: /^Not copied, slide 1/ })).toBeInTheDocument();
  });

  it("offers no Copy as PNG where no host draws slides, as in a share", () => {
    render(
      <CanvasDocument
        definition={{ ...canvasFixture, blocks: [chart, mockup, deck] }}
        designAssetRuntime={{ resolve: async () => undefined }}
      />,
    );
    expect(screen.queryByRole("button", { name: /Copy as PNG/ })).toBeNull();
  });
});
