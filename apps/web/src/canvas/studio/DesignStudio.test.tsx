import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { decodeCanvasBlock, type CanvasDesignBlock } from "@octant/contracts/canvas";
import { readDesignFrameLayers } from "@octant/domain";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DesignBlock } from "../blocks/DesignBlock";
import type { DesignFontRuntime } from "../blocks/designDocument";
import { DesignLayersPanel } from "./DesignLayersPanel";
import { computeFitView, DesignStudio } from "./DesignStudio";

function studioFixture(): CanvasDesignBlock {
  const block = decodeCanvasBlock({
    blockId: "release-bento",
    schemaVersion: 32,
    kind: "design",
    title: "Release Bento",
    size: "desktop",
    frames: [
      {
        frameId: "hero",
        title: "Hero",
        customSize: { width: 1200, height: 900 },
        html: '<section data-octant-id="root"><h1 data-octant-id="headline" style="font-size:48px">Octant 2.0</h1><p data-octant-id="subcopy">Ship faster together.</p></section>',
      },
    ],
  });
  if (block.kind !== "design") throw new Error("Expected design block fixture.");
  return block;
}

afterEach(() => {
  cleanup();
});

function studioBar(): HTMLElement {
  const bar = screen.getByTestId("design-studio").querySelector<HTMLElement>(".canvas-bar");
  if (bar === null) throw new Error("The Studio drew no bar.");
  return bar;
}

describe("DesignStudio", () => {
  it("renders static design frames with allow-same-origin only and never combines allow-scripts", () => {
    const block = studioFixture();
    const { container } = render(
      <DesignStudio
        assetUrls={new Map()}
        block={block}
        onClose={vi.fn()}
        onUpdateBlock={vi.fn()}
      />,
    );

    const iframes = Array.from(container.querySelectorAll("iframe"));
    expect(iframes.length).toBe(1);
    for (const iframe of iframes) {
      const sandbox = iframe.getAttribute("sandbox") ?? "";
      expect(sandbox).toBe("allow-same-origin");
      expect(sandbox.includes("allow-scripts")).toBe(false);
    }
    expect(screen.getByTestId("design-studio-layers")).toBeTruthy();
    expect(screen.getByTestId("design-studio-layer-list").textContent).toContain("Octant 2.0");
  });

  it("names the design in the expanded Studio however many frames it holds", () => {
    const block = studioFixture();
    const [frame] = block.frames;
    if (frame === undefined) throw new Error("Expected a frame.");
    const several: CanvasDesignBlock = {
      ...block,
      frames: [frame, { ...frame, frameId: "second" as typeof frame.frameId, title: "Second" }],
    };
    render(
      <DesignStudio
        assetUrls={new Map()}
        block={several}
        mode="dialog"
        onClose={vi.fn()}
        onUpdateBlock={vi.fn()}
      />,
    );
    const bar = studioBar();
    expect(bar.querySelector(".canvas-bar__name")).toHaveTextContent("Release Bento");
    expect(within(bar).getByRole("button", { name: /2 frames/ })).toBeInTheDocument();
  });

  it("holds Inspect, Assets and Prototype as named tabs of one panel", () => {
    render(
      <DesignStudio
        assetUrls={new Map()}
        block={studioFixture()}
        onClose={vi.fn()}
        onUpdateBlock={vi.fn()}
      />,
    );
    const tabs = screen.getAllByRole("tab").map((tab) => tab.textContent);
    expect(tabs).toEqual(["Inspect", "Assets", "Prototype"]);
    expect(screen.getByRole("tab", { name: "Inspect" })).toHaveAttribute("aria-selected", "true");
    fireEvent.click(screen.getByRole("tab", { name: "Assets" }));
    expect(screen.getByTestId("design-studio-assets")).toBeInTheDocument();
    expect(screen.queryByTestId("design-studio-inspector")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Hide design panel" }));
    expect(screen.queryByRole("tab")).toBeNull();
  });

  it("names a layer by what it is, and keeps the tag for the details", () => {
    render(
      <DesignStudio
        assetUrls={new Map()}
        block={studioFixture()}
        onClose={vi.fn()}
        onUpdateBlock={vi.fn()}
      />,
    );
    const layer = screen.getByRole("button", { name: "Heading, Octant 2.0" });
    expect(layer).not.toHaveTextContent("h1");
    fireEvent.click(layer);
    expect(screen.getByTestId("design-studio-inspector")).toHaveTextContent("Heading");
    expect(screen.getByTestId("design-studio-inspector")).toHaveTextContent("h1 #headline");
  });

  it("lists text on text layers only, with inner groups folded until one is opened or picked", () => {
    const base = studioFixture();
    const [frame] = base.frames;
    if (frame === undefined) throw new Error("Expected a frame.");
    const block: CanvasDesignBlock = {
      ...base,
      frames: [
        {
          ...frame,
          html: '<main data-octant-id="root"><section data-octant-id="hero"><h1 data-octant-id="title">Plan the trip</h1><div data-octant-id="div-1"><p data-octant-id="one">Start a plan</p><div data-octant-id="div-2"><p data-octant-id="two">See how it works</p></div></div></section></main>',
        },
      ],
    };
    const panel = (layerId?: string) => (
      <DesignLayersPanel
        block={block}
        layers={readDesignFrameLayers(block.frames[0]?.html ?? "")}
        onAddFrame={vi.fn()}
        onDeleteFrame={vi.fn()}
        onDeleteLayer={vi.fn()}
        onDuplicateFrame={vi.fn()}
        onDuplicateLayer={vi.fn()}
        onHoverLayer={vi.fn()}
        onMoveLayer={vi.fn()}
        onSelectFrame={vi.fn()}
        onSelectLayer={vi.fn()}
        onToggleLayerVisibility={vi.fn()}
        selection={{
          frameId: String(frame.frameId),
          ...(layerId === undefined ? {} : { layerId }),
        }}
      />
    );
    const scrolled: string[] = [];
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this.getAttribute("data-layer-id") ?? "");
    };
    try {
      const { rerender } = render(panel());
      const names = () =>
        screen
          .getAllByTestId(/^design-layer-select-/)
          .map((button) => button.getAttribute("aria-label"));
      expect(names()).toEqual(["Main", "Section, Hero", "Heading, Plan the trip", "Group"]);

      // Picked on the board: every group on the way opens and the row is shown.
      rerender(panel("two"));
      expect(names()).toEqual([
        "Main",
        "Section, Hero",
        "Heading, Plan the trip",
        "Group",
        "Text, Start a plan",
        "Group",
        "Text, See how it works",
      ]);
      expect(scrolled).toEqual(["two"]);

      // Folding is still the person's, and the folded row stands for the pick.
      const fold = screen.getByTestId("design-layer-fold-div-1");
      expect(fold).toHaveAttribute("aria-expanded", "true");
      fireEvent.click(fold);
      expect(fold).toHaveAttribute("aria-expanded", "false");
      expect(names()).toHaveLength(4);
      expect(fold.closest("li")).toHaveClass("design-studio__row--hovered");
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  it("gives a layer's words up for its actions, and keeps them where it has none", () => {
    const styles = readFileSync(
      resolve(process.cwd(), "src/styles/canvas-design-studio.css"),
      "utf8",
    );
    const rule =
      /\n\.design-studio__layer-list\s+\.design-studio__row:[^{]*__row-hint \{[^}]*\}/.exec(
        styles,
      )?.[0];
    const sheet = document.createElement("style");
    sheet.textContent = rule ?? "";
    document.head.append(sheet);
    const studio = (readOnly: boolean) => (
      <DesignStudio
        assetUrls={new Map()}
        block={studioFixture()}
        onClose={vi.fn()}
        onUpdateBlock={vi.fn()}
        readOnly={readOnly}
      />
    );
    const words = () => {
      const row = screen.getByTestId("design-layer-select-headline");
      act(() => row.focus());
      return getComputedStyle(within(row).getByText("Octant 2.0")).display;
    };
    try {
      const { rerender } = render(studio(false));
      expect(screen.getByRole("button", { name: "Hide Octant 2.0" })).toBeInTheDocument();
      expect(words()).toBe("none");
      rerender(studio(true));
      expect(screen.queryByRole("button", { name: "Hide Octant 2.0" })).toBeNull();
      expect(words()).not.toBe("none");
    } finally {
      sheet.remove();
    }
  });

  it("has one Undo and one zoom control, in its bar", () => {
    const onUndo = vi.fn();
    render(
      <DesignStudio
        assetUrls={new Map()}
        block={studioFixture()}
        canUndo
        onClose={vi.fn()}
        onUndo={onUndo}
        onUpdateBlock={vi.fn()}
      />,
    );
    const bar = studioBar();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(onUndo).toHaveBeenCalledOnce();
    const zoom = within(bar).getByRole("group", { name: /^Zoom/ });
    fireEvent.click(within(zoom).getByRole("button", { name: "Zoom in" }));
    fireEvent.click(within(zoom).getByRole("button", { name: "Fit frame to view (0)" }));
    expect(screen.getAllByRole("button", { name: "Zoom in" })).toHaveLength(1);
  });

  it("commits atomic text and style edits through onUpdateBlock when inspecting a layer", () => {
    let current = studioFixture();
    const onUpdateBlock = vi.fn((next: CanvasDesignBlock) => {
      current = next;
    });
    const { rerender } = render(
      <DesignStudio
        assetUrls={new Map()}
        block={current}
        onClose={vi.fn()}
        onUpdateBlock={onUpdateBlock}
      />,
    );

    fireEvent.click(screen.getByTestId("design-layer-select-headline"));
    const textArea = screen.getByTestId("design-inspector-text");
    fireEvent.change(textArea, { target: { value: "Octant Studio" } });
    expect(onUpdateBlock).toHaveBeenCalled();
    expect(current.frames[0]?.html).toContain("Octant Studio");

    rerender(
      <DesignStudio
        assetUrls={new Map()}
        block={current}
        onClose={vi.fn()}
        onUpdateBlock={onUpdateBlock}
      />,
    );

    const fillInput = screen.getByTestId("design-inspector-fill");
    fireEvent.change(fillInput, { target: { value: "#faf8f4" } });
    expect(current.frames[0]?.html).toContain("background-color: #faf8f4");
  });

  it("inserts boxes, adds frames, and duplicates layers via studio tools", () => {
    let current = studioFixture();
    const onUpdateBlock = vi.fn((next: CanvasDesignBlock) => {
      current = next;
    });
    const { rerender } = render(
      <DesignStudio
        assetUrls={new Map()}
        block={current}
        onClose={vi.fn()}
        onUpdateBlock={onUpdateBlock}
      />,
    );

    fireEvent.click(screen.getByTestId("design-studio-add-frame"));
    expect(current.frames.length).toBe(2);

    rerender(
      <DesignStudio
        assetUrls={new Map()}
        block={current}
        onClose={vi.fn()}
        onUpdateBlock={onUpdateBlock}
      />,
    );

    fireEvent.click(screen.getByTestId("design-studio-tool-box"));
    fireEvent.click(screen.getByTestId("design-studio-overlay-hero"));
    expect(current.frames[0]?.html).toContain("border-radius:12px");
  });

  it("draws a box where the person drags with the box tool", () => {
    let current = studioFixture();
    render(
      <DesignStudio
        assetUrls={new Map()}
        block={current}
        onClose={vi.fn()}
        onUpdateBlock={(next) => {
          current = next;
        }}
      />,
    );
    fireEvent.click(screen.getByTestId("design-studio-tool-box"));
    const overlay = screen.getByTestId("design-studio-overlay-hero");
    // The studio opens at 60%, so 60 by 30 pixels on screen are 100 by 50 in the frame.
    fireEvent.pointerDown(overlay, { button: 0, clientX: 60, clientY: 30, pointerId: 1 });
    fireEvent.pointerMove(overlay, { clientX: 120, clientY: 60, pointerId: 1 });
    fireEvent.pointerUp(overlay, { clientX: 120, clientY: 60, pointerId: 1 });
    fireEvent.click(overlay);

    expect(current.frames[0]?.html).toContain(
      "position:absolute;left:100px;top:50px;width:100px;height:50px",
    );
    expect(current.frames[0]?.html).not.toContain("width:240px");
    expect(screen.getByTestId("design-studio-tool-box")).toHaveAttribute("aria-pressed", "false");
  });

  it("downloads a Google Font through the host runtime, declares it on the design, and applies it to the selected layer", async () => {
    let current = studioFixture();
    const onUpdateBlock = vi.fn((next: CanvasDesignBlock) => {
      current = next;
    });
    const downloadGoogleFont = vi.fn<DesignFontRuntime["downloadGoogleFont"]>(async (req) => ({
      kind: "ready",
      family: req.family,
      cached: false,
      faces: [
        {
          family: req.family,
          weight: "400",
          style: "normal",
          status: "resolved",
          mediaType: "font/woff2",
          data: "d09GMg==",
        },
      ],
    }));
    const fontRuntime: DesignFontRuntime = {
      listCatalog: async () => ({ kind: "ready", fonts: [] }),
      downloadGoogleFont,
    };

    render(
      <DesignStudio
        assetUrls={new Map()}
        block={current}
        fontRuntime={fontRuntime}
        onClose={vi.fn()}
        onUpdateBlock={onUpdateBlock}
      />,
    );

    fireEvent.click(screen.getByTestId("design-layer-select-headline"));
    fireEvent.change(screen.getByTestId("design-google-font-input"), {
      target: { value: "Playfair Display" },
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId("design-google-font-download"));
    });

    expect(downloadGoogleFont).toHaveBeenCalledWith({
      family: "Playfair Display",
      weights: [400, 500, 600, 700],
    });
    expect(current.fonts?.some((font) => font.family === "Playfair Display")).toBe(true);
    expect(screen.getByTestId("design-font-status").textContent).toContain("Playfair Display");
  });

  it("offers Edit in Studio on editable static designs and running prototypes, and opens a running one with Run beside Design", async () => {
    const staticDesign = studioFixture();
    const { rerender } = render(
      <DesignBlock block={staticDesign} editRuntime={{ onUpdateBlock: vi.fn() }} />,
    );

    const openBtn = screen.getByTestId("design-open-studio");
    fireEvent.click(openBtn);
    await waitFor(() => {
      expect(screen.getByTestId("design-studio")).toBeTruthy();
    });

    const runningBlock = decodeCanvasBlock({
      blockId: "proto",
      schemaVersion: 18,
      kind: "design",
      title: "Proto",
      size: "phone",
      runsScript: true,
      frames: [{ frameId: "f1", title: "Screen", html: "<p>Hi</p>" }],
    });
    if (runningBlock.kind !== "design") throw new Error("Expected design block.");

    rerender(<DesignBlock block={runningBlock} editRuntime={{ onUpdateBlock: vi.fn() }} />);
    fireEvent.click(screen.getByTestId("design-open-studio"));
    expect(await screen.findByTestId("design-studio-stage")).toBeTruthy();

    // Without a way to edit it, a running prototype is only run.
    rerender(<DesignBlock block={runningBlock} />);
    expect(screen.queryByTestId("design-open-studio")).toBeNull();
  });

  it("renders inline compact studio with collapsed floating panels, Expand action, and read-only history guard", () => {
    const block = studioFixture();
    const onExpandDialog = vi.fn();
    const { rerender } = render(
      <DesignStudio
        assetUrls={new Map()}
        block={block}
        compact
        mode="inline"
        onExpandDialog={onExpandDialog}
        onUpdateBlock={vi.fn()}
      />,
    );

    expect(screen.getByTestId("design-studio").getAttribute("data-mode")).toBe("inline");
    expect(screen.queryByTestId("design-studio-close")).toBeNull();
    expect(screen.queryByTestId("design-studio-layers")).toBeNull();
    expect(screen.queryByTestId("design-studio-inspector")).toBeNull();

    // Toggling Layers then Inspector in compact mode keeps one floating drawer open at a time.
    fireEvent.click(screen.getByRole("button", { name: "Show layers panel" }));
    expect(screen.getByTestId("design-studio-layers")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show design panel" }));
    expect(screen.getByTestId("design-studio-inspector")).toBeTruthy();
    expect(screen.queryByTestId("design-studio-layers")).toBeNull();

    fireEvent.click(screen.getByTestId("design-studio-expand"));
    expect(onExpandDialog).toHaveBeenCalledTimes(1);

    // Historical versions stay pannable/inspectable while hiding mutation controls.
    rerender(
      <DesignStudio
        assetUrls={new Map()}
        block={block}
        mode="inline"
        onUpdateBlock={vi.fn()}
        readOnly
      />,
    );
    expect(screen.getByTestId("design-studio-readonly")).toHaveTextContent("Older version");
    expect(screen.queryByTestId("design-studio-tool-box")).toBeNull();
    expect(screen.queryByTestId("design-studio-inspector")).toBeNull();
  });

  it("leaves the board its room in a phone's window, where a panel floats over it once asked for", () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query === "(max-width: 760px)",
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    try {
      render(
        <DesignStudio
          assetUrls={new Map()}
          block={studioFixture()}
          mode="inline"
          onUpdateBlock={vi.fn()}
        />,
      );
      expect(screen.queryByTestId("design-studio-layers")).toBeNull();
      expect(screen.queryByTestId("design-studio-inspector")).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Show layers panel" }));
      expect(screen.getByTestId("design-studio-layers")).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Show design panel" }));
      expect(screen.queryByTestId("design-studio-layers")).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("normalizes missing layer IDs before applying Studio edits to unlabelled frames", () => {
    const unlabelled = decodeCanvasBlock({
      blockId: "unlabelled",
      schemaVersion: 32,
      kind: "design",
      title: "Unlabelled",
      size: "desktop",
      frames: [
        {
          frameId: "f1",
          title: "Frame 1",
          html: "<section><h1>Title</h1><p>Body</p></section>",
        },
      ],
    });
    if (unlabelled.kind !== "design") throw new Error("Expected design block.");
    let current = unlabelled;
    const onUpdateBlock = vi.fn((next: CanvasDesignBlock) => {
      current = next;
    });
    render(
      <DesignStudio
        assetUrls={new Map()}
        block={current}
        onClose={vi.fn()}
        onUpdateBlock={onUpdateBlock}
      />,
    );

    const headingButton = screen.getByRole("button", { name: "Heading, Title" });
    fireEvent.click(headingButton);
    fireEvent.change(screen.getByTestId("design-inspector-text"), {
      target: { value: "Updated title" },
    });
    expect(onUpdateBlock).toHaveBeenCalled();
    expect(current.frames[0]?.html).toContain("Updated title");
    expect(current.frames[0]?.html).toContain("data-octant-id=");
  });

  it("edits full text beyond 64 characters without truncating and suspends shortcuts when inactive", () => {
    const longCopy =
      "Describe the UI, bento card, or layout in your thread — fast & reliable editing with zero truncation past 64 characters.";
    const block = decodeCanvasBlock({
      blockId: "long-copy",
      schemaVersion: 32,
      kind: "design",
      title: "Long Copy",
      size: "desktop",
      frames: [
        {
          frameId: "f1",
          title: "Frame 1",
          html: '<section data-octant-id="root"><p data-octant-id="copy">Describe the UI, bento card, or layout in your thread — fast &amp; reliable editing with zero truncation past 64 characters.</p></section>',
        },
      ],
    });
    if (block.kind !== "design") throw new Error("Expected design block.");
    let current = block;
    const onUndo = vi.fn();
    const { rerender } = render(
      <DesignStudio
        assetUrls={new Map()}
        block={current}
        canUndo
        onClose={vi.fn()}
        onUndo={onUndo}
        onUpdateBlock={(next) => {
          current = next;
        }}
        shortcutsActive
      />,
    );

    fireEvent.click(screen.getByTestId("design-layer-select-copy"));
    const textarea = screen.getByTestId<HTMLTextAreaElement>("design-inspector-text");
    expect(textarea.value).toBe(longCopy);
    fireEvent.change(textarea, { target: { value: `${longCopy} Ready.` } });
    expect(current.frames[0]?.html).toContain("Ready.");
    expect(current.frames[0]?.html).toContain("fast &amp; reliable");

    // Suspend shortcuts while a modal dialog or player owns keyboard focus.
    rerender(
      <DesignStudio
        assetUrls={new Map()}
        block={current}
        canUndo
        onClose={vi.fn()}
        onUndo={onUndo}
        onUpdateBlock={(next) => {
          current = next;
        }}
        shortcutsActive={false}
      />,
    );
    fireEvent.keyDown(window, { key: "z", metaKey: true });
    expect(onUndo).not.toHaveBeenCalled();
  });

  it("applies an async Google Font download against the latest draft without clobbering concurrent edits", async () => {
    let current = studioFixture();
    let resolveDownload!: (
      outcome: Awaited<ReturnType<DesignFontRuntime["downloadGoogleFont"]>>,
    ) => void;
    const fontRuntime: DesignFontRuntime = {
      listCatalog: async () => ({ kind: "ready", fonts: [] }),
      downloadGoogleFont: () =>
        new Promise((resolve) => {
          resolveDownload = resolve;
        }),
    };
    const onUpdateBlock = vi.fn((next: CanvasDesignBlock) => {
      current = next;
    });
    const { rerender } = render(
      <DesignStudio
        assetUrls={new Map()}
        block={current}
        fontRuntime={fontRuntime}
        onClose={vi.fn()}
        onUpdateBlock={onUpdateBlock}
      />,
    );

    fireEvent.click(screen.getByTestId("design-layer-select-headline"));
    fireEvent.change(screen.getByTestId("design-google-font-input"), {
      target: { value: "Playfair Display" },
    });
    fireEvent.click(screen.getByTestId("design-google-font-download"));

    // While the download is pending, add a new frame and edit the headline text.
    fireEvent.click(screen.getByTestId("design-studio-add-frame"));
    rerender(
      <DesignStudio
        assetUrls={new Map()}
        block={current}
        fontRuntime={fontRuntime}
        onClose={vi.fn()}
        onUpdateBlock={onUpdateBlock}
      />,
    );
    expect(current.frames).toHaveLength(2);

    await act(async () => {
      resolveDownload({
        kind: "ready",
        family: "Playfair Display",
        cached: false,
        faces: [
          {
            family: "Playfair Display",
            weight: "400",
            style: "normal",
            status: "resolved",
            mediaType: "font/woff2",
            data: "d09GMg==",
          },
        ],
      });
      await Promise.resolve();
    });

    // Both the concurrently added frame and the newly downloaded font survive.
    expect(current.frames).toHaveLength(2);
    expect(current.fonts?.some((font) => font.family === "Playfair Display")).toBe(true);
    expect(current.frames[0]?.html).toContain("Playfair Display");
  });

  it("rejects out-of-schema frame width (>2560) and height (>4096) in the inspector", () => {
    let current = studioFixture();
    const onUpdateBlock = vi.fn((next: CanvasDesignBlock) => {
      current = next;
    });
    render(
      <DesignStudio
        assetUrls={new Map()}
        block={current}
        onClose={vi.fn()}
        onUpdateBlock={onUpdateBlock}
      />,
    );

    fireEvent.change(screen.getByTestId("design-inspector-frame-width"), {
      target: { value: "3000" },
    });
    fireEvent.change(screen.getByTestId("design-inspector-frame-height"), {
      target: { value: "4500" },
    });
    expect(onUpdateBlock).not.toHaveBeenCalled();

    fireEvent.change(screen.getByTestId("design-inspector-frame-width"), {
      target: { value: "2560" },
    });
    expect(current.frames[0]?.customSize).toEqual({ width: 2560, height: 900 });
  });

  it("allows clearing and typing intermediate frame dimension values before committing valid bounds", () => {
    let current = studioFixture();
    const onUpdateBlock = vi.fn((next: CanvasDesignBlock) => {
      current = next;
    });
    const { rerender } = render(
      <DesignStudio
        assetUrls={new Map()}
        block={current}
        onClose={vi.fn()}
        onUpdateBlock={onUpdateBlock}
      />,
    );

    const widthInput = screen.getByTestId("design-inspector-frame-width") as HTMLInputElement;
    const heightInput = screen.getByTestId("design-inspector-frame-height") as HTMLInputElement;

    // Replacing 1440 with 390 by typing "", "3", "39", "390" keeps intermediate text in the field.
    fireEvent.change(widthInput, { target: { value: "" } });
    expect(widthInput.value).toBe("");
    fireEvent.change(widthInput, { target: { value: "3" } });
    expect(widthInput.value).toBe("3");
    fireEvent.change(widthInput, { target: { value: "39" } });
    expect(widthInput.value).toBe("39");
    expect(onUpdateBlock).not.toHaveBeenCalled();

    fireEvent.change(widthInput, { target: { value: "390" } });
    expect(current.frames[0]?.customSize).toEqual({ width: 390, height: 900 });
    rerender(
      <DesignStudio
        assetUrls={new Map()}
        block={current}
        onClose={vi.fn()}
        onUpdateBlock={onUpdateBlock}
      />,
    );
    expect(widthInput.value).toBe("390");

    // Typing an out-of-range height keeps the draft until blur restores the committed height.
    fireEvent.change(heightInput, { target: { value: "8" } });
    expect(heightInput.value).toBe("8");
    fireEvent.blur(heightInput);
    expect(heightInput.value).toBe("900");

    // Typing a valid height character-by-character commits 844.
    fireEvent.change(heightInput, { target: { value: "84" } });
    expect(heightInput.value).toBe("84");
    fireEvent.change(heightInput, { target: { value: "844" } });
    expect(current.frames[0]?.customSize).toEqual({ width: 390, height: 844 });
  });

  it("enforces CANVAS_MAX_DESIGN_FRAMES (24) before adding or duplicating frames", () => {
    const fullBlock = decodeCanvasBlock({
      blockId: "full-deck",
      schemaVersion: 32,
      kind: "design",
      title: "Full Deck",
      size: "desktop",
      frames: Array.from({ length: 24 }, (_, idx) => ({
        frameId: `f-${String(idx + 1)}`,
        title: `Frame ${String(idx + 1)}`,
        html: '<section data-octant-id="root"><p data-octant-id="p">Hi</p></section>',
      })),
    });
    if (fullBlock.kind !== "design") throw new Error("Expected design block.");
    const onUpdateBlock = vi.fn();
    render(
      <DesignStudio
        assetUrls={new Map()}
        block={fullBlock}
        onClose={vi.fn()}
        onUpdateBlock={onUpdateBlock}
      />,
    );

    expect(screen.getByTestId("design-studio-add-frame")).toBeDisabled();
    fireEvent.keyDown(window, { key: "f" });
    expect(onUpdateBlock).not.toHaveBeenCalled();
    expect(screen.getByRole("status").textContent).toContain("24 frames");
  });

  it("refuses a ninth declared font family before modifying layer styles and allows removing an existing font", async () => {
    const eightFonts = Array.from({ length: 8 }, (_, idx) => ({
      family: `Font ${String(idx + 1)}`,
      source: { kind: "google-font" as const, weights: [400] },
    }));
    const fullFontsBlock = decodeCanvasBlock({
      blockId: "font-cap",
      schemaVersion: 32,
      kind: "design",
      title: "Font Cap",
      size: "desktop",
      fonts: eightFonts,
      frames: [
        {
          frameId: "home",
          title: "Home",
          html: '<section data-octant-id="root"><h1 data-octant-id="title">Title</h1></section>',
        },
      ],
    });
    if (fullFontsBlock.kind !== "design") throw new Error("Expected design block.");

    let current = fullFontsBlock;
    const onUpdateBlock = vi.fn((next: CanvasDesignBlock) => {
      current = next;
    });
    const downloadGoogleFont = vi.fn<DesignFontRuntime["downloadGoogleFont"]>(async () => ({
      kind: "ready",
      family: "Playfair Display",
      cached: false,
      faces: [
        {
          family: "Playfair Display",
          weight: "400",
          style: "normal",
          status: "resolved",
          mediaType: "font/woff2",
          data: "d09GMg==",
        },
      ],
    }));
    const fontRuntime: DesignFontRuntime = {
      listCatalog: async () => ({ kind: "ready", fonts: [] }),
      downloadGoogleFont,
    };

    const { rerender } = render(
      <DesignStudio
        allowProjectFonts
        assetUrls={new Map()}
        block={current}
        fontRuntime={fontRuntime}
        onClose={vi.fn()}
        onUpdateBlock={onUpdateBlock}
      />,
    );

    fireEvent.click(screen.getByTestId("design-layer-select-title"));
    fireEvent.change(screen.getByTestId("design-google-font-input"), {
      target: { value: "Playfair Display" },
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId("design-google-font-download"));
    });

    expect(downloadGoogleFont).not.toHaveBeenCalled();
    expect(onUpdateBlock).not.toHaveBeenCalled();
    expect(screen.getByTestId("design-font-status").textContent).toContain("8 font families");
    expect(current.frames[0]?.html).not.toContain("Playfair Display");

    // Removing one declared font opens a slot so the ninth font can now be added.
    fireEvent.click(screen.getByRole("button", { name: "Remove font Font 1" }));
    expect(current.fonts?.length).toBe(7);
    rerender(
      <DesignStudio
        allowProjectFonts
        assetUrls={new Map()}
        block={current}
        fontRuntime={fontRuntime}
        onClose={vi.fn()}
        onUpdateBlock={onUpdateBlock}
      />,
    );

    await act(async () => {
      fireEvent.click(screen.getByTestId("design-google-font-download"));
    });
    expect(downloadGoogleFont).toHaveBeenCalledTimes(1);
    expect(current.fonts?.some((f) => f.family === "Playfair Display")).toBe(true);
    expect(current.frames[0]?.html).toContain("Playfair Display");
  });

  it("persists position adjustments alongside width and height when resizing from the north-west handle", () => {
    const positionedBlock = decodeCanvasBlock({
      blockId: "resize-nw",
      schemaVersion: 32,
      kind: "design",
      title: "Resize NW",
      size: "desktop",
      frames: [
        {
          frameId: "home",
          title: "Home",
          html: '<section data-octant-id="root"><div data-octant-id="card" style="position:absolute;left:100px;top:80px;width:200px;height:120px">Card</div></section>',
        },
      ],
    });
    if (positionedBlock.kind !== "design") throw new Error("Expected design block.");

    let current = positionedBlock;
    const onUpdateBlock = vi.fn((next: CanvasDesignBlock) => {
      current = next;
    });
    const { container } = render(
      <DesignStudio
        assetUrls={new Map()}
        block={current}
        onClose={vi.fn()}
        onUpdateBlock={onUpdateBlock}
      />,
    );

    // Seed the iframe DOM so DesignArtboard measures the selected layer's bounding box.
    const iframe = container.querySelector("iframe");
    expect(iframe).not.toBeNull();
    const doc = iframe?.contentDocument;
    if (doc !== null && doc !== undefined) {
      doc.body.innerHTML =
        '<div class="octant-frame"><section data-octant-id="root"><div data-octant-id="card">Card</div></section></div>';
      const cardEl = doc.querySelector('[data-octant-id="card"]');
      if (cardEl !== null) {
        Object.defineProperty(cardEl, "getBoundingClientRect", {
          value: () => ({
            left: 100,
            top: 80,
            right: 300,
            bottom: 200,
            width: 200,
            height: 120,
            x: 100,
            y: 80,
            toJSON: () => ({}),
          }),
        });
      }
    }

    fireEvent.click(screen.getByTestId("design-layer-select-card"));
    const nwHandle = screen.getByRole("button", { name: "Resize nw" });
    // Default zoom is 0.6; dragging clientX/clientY by (+18, +12) shifts frame coords by (+30, +20).
    fireEvent.pointerDown(nwHandle, { clientX: 100, clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(nwHandle, { clientX: 118, clientY: 112, pointerId: 1 });
    fireEvent.pointerUp(nwHandle, { clientX: 118, clientY: 112, pointerId: 1 });

    expect(current.frames[0]?.html).toContain("width: 170px");
    expect(current.frames[0]?.html).toContain("height: 100px");
    expect(current.frames[0]?.html).toContain("left: 130px");
    expect(current.frames[0]?.html).toContain("top: 100px");
  });

  it("preserves non-px CSS units with calc() when applying positional deltas on resize or move", () => {
    const responsiveBlock = decodeCanvasBlock({
      blockId: "resize-units",
      schemaVersion: 32,
      kind: "design",
      title: "Responsive Units",
      size: "desktop",
      frames: [
        {
          frameId: "home",
          title: "Home",
          html: '<section data-octant-id="root"><div data-octant-id="card" style="position:absolute;left:50%;top:2rem;width:200px;height:120px">Card</div></section>',
        },
      ],
    });
    if (responsiveBlock.kind !== "design") throw new Error("Expected design block.");

    let current = responsiveBlock;
    const onUpdateBlock = vi.fn((next: CanvasDesignBlock) => {
      current = next;
    });
    const { container, rerender } = render(
      <DesignStudio
        assetUrls={new Map()}
        block={current}
        onClose={vi.fn()}
        onUpdateBlock={onUpdateBlock}
      />,
    );

    const seedCardRect = () => {
      const doc = container.querySelector("iframe")?.contentDocument;
      if (doc === null || doc === undefined) return;
      doc.body.innerHTML =
        '<div class="octant-frame"><section data-octant-id="root"><div data-octant-id="card">Card</div></section></div>';
      const cardEl = doc.querySelector('[data-octant-id="card"]');
      if (cardEl !== null) {
        Object.defineProperty(cardEl, "getBoundingClientRect", {
          value: () => ({
            left: 200,
            top: 32,
            right: 400,
            bottom: 152,
            width: 200,
            height: 120,
            x: 200,
            y: 32,
            toJSON: () => ({}),
          }),
        });
      }
    };
    seedCardRect();

    fireEvent.click(screen.getByTestId("design-layer-select-card"));
    const nwHandle = screen.getByRole("button", { name: "Resize nw" });
    // Default zoom is 0.6; dragging clientX/clientY by (+6, +6) shifts frame coords by (+10, +10).
    fireEvent.pointerDown(nwHandle, { clientX: 100, clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(nwHandle, { clientX: 106, clientY: 106, pointerId: 1 });
    fireEvent.pointerUp(nwHandle, { clientX: 106, clientY: 106, pointerId: 1 });

    expect(current.frames[0]?.html).toContain("left: calc(50% + 10px)");
    expect(current.frames[0]?.html).toContain("top: calc(2rem + 10px)");

    // Second drag collapses the existing calc() offset instead of nesting calc(calc(...)).
    rerender(
      <DesignStudio
        assetUrls={new Map()}
        block={current}
        onClose={vi.fn()}
        onUpdateBlock={onUpdateBlock}
      />,
    );
    seedCardRect();
    const nwHandleAgain = screen.getByRole("button", { name: "Resize nw" });
    fireEvent.pointerDown(nwHandleAgain, { clientX: 100, clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(nwHandleAgain, { clientX: 106, clientY: 94, pointerId: 1 });
    fireEvent.pointerUp(nwHandleAgain, { clientX: 106, clientY: 94, pointerId: 1 });

    expect(current.frames[0]?.html).toContain("left: calc(50% + 20px)");
    expect(current.frames[0]?.html).toContain("top: 2rem");
    expect(current.frames[0]?.html).not.toContain("calc(calc(");
  });

  it("converts resized bounds to content-box dimensions and leaves the unchanged axis untouched", () => {
    const paddedBlock = decodeCanvasBlock({
      blockId: "resize-box-sizing",
      schemaVersion: 32,
      kind: "design",
      title: "Box Sizing",
      size: "desktop",
      frames: [
        {
          frameId: "home",
          title: "Home",
          html: '<section data-octant-id="root"><div data-octant-id="pill" style="box-sizing:content-box;padding:16px;border:2px solid #111;width:100px">Pill</div></section>',
        },
      ],
    });
    if (paddedBlock.kind !== "design") throw new Error("Expected design block.");

    let current = paddedBlock;
    const onUpdateBlock = vi.fn((next: CanvasDesignBlock) => {
      current = next;
    });
    const { container } = render(
      <DesignStudio
        assetUrls={new Map()}
        block={current}
        onClose={vi.fn()}
        onUpdateBlock={onUpdateBlock}
      />,
    );

    const iframe = container.querySelector("iframe");
    const doc = iframe?.contentDocument;
    if (doc !== null && doc !== undefined) {
      doc.body.innerHTML =
        '<div class="octant-frame"><section data-octant-id="root"><div data-octant-id="pill" style="box-sizing:content-box;padding:16px;border:2px solid #111;width:100px">Pill</div></section></div>';
      const pillEl = doc.querySelector('[data-octant-id="pill"]');
      if (pillEl !== null) {
        // Rendered border-box width is 100 + 32 (padding) + 4 (border) = 136px.
        Object.defineProperty(pillEl, "getBoundingClientRect", {
          value: () => ({
            left: 20,
            top: 20,
            right: 156,
            bottom: 100,
            width: 136,
            height: 80,
            x: 20,
            y: 20,
            toJSON: () => ({}),
          }),
        });
      }
    }

    fireEvent.click(screen.getByTestId("design-layer-select-pill"));
    const eastHandle = screen.getByRole("button", { name: "Resize e" });
    // Default zoom is 0.6; dragging clientX by +6 shifts width by +10px (136 -> 146 border-box, 110 content-box).
    fireEvent.pointerDown(eastHandle, { clientX: 100, clientY: 50, pointerId: 1 });
    fireEvent.pointerMove(eastHandle, { clientX: 106, clientY: 50, pointerId: 1 });
    fireEvent.pointerUp(eastHandle, { clientX: 106, clientY: 50, pointerId: 1 });

    expect(current.frames[0]?.html).toContain("width: 110px");
    expect(current.frames[0]?.html).not.toContain("width: 146px");
    expect(current.frames[0]?.html).not.toContain("height:");
  });

  it("includes shorthand and stylesheet-computed margins when applying drag and resize movement deltas", () => {
    const styledBlock = decodeCanvasBlock({
      blockId: "margin-deltas",
      schemaVersion: 32,
      kind: "design",
      title: "Margin Deltas",
      size: "desktop",
      styles: ".sheet-card { margin: 40px 0 0 40px; }",
      frames: [
        {
          frameId: "home",
          title: "Home",
          html: '<section data-octant-id="root"><div data-octant-id="shorthand" style="margin:40px">Shorthand</div><div class="sheet-card" data-octant-id="sheet">Sheet</div></section>',
        },
      ],
    });
    if (styledBlock.kind !== "design") throw new Error("Expected design block.");

    let current = styledBlock;
    const onUpdateBlock = vi.fn((next: CanvasDesignBlock) => {
      current = next;
    });
    const { container, rerender } = render(
      <DesignStudio
        assetUrls={new Map()}
        block={current}
        onClose={vi.fn()}
        onUpdateBlock={onUpdateBlock}
      />,
    );

    const seedDom = () => {
      const doc = container.querySelector("iframe")?.contentDocument;
      if (doc === null || doc === undefined) return;
      doc.head.innerHTML = "<style>.sheet-card { margin: 40px 0 0 40px; }</style>";
      doc.body.innerHTML =
        '<div class="octant-frame"><section data-octant-id="root"><div data-octant-id="shorthand" style="margin:40px">Shorthand</div><div class="sheet-card" data-octant-id="sheet">Sheet</div></section></div>';
      for (const id of ["shorthand", "sheet"]) {
        const el = doc.querySelector(`[data-octant-id="${id}"]`);
        if (el !== null) {
          Object.defineProperty(el, "getBoundingClientRect", {
            value: () => ({
              left: 40,
              top: 40,
              right: 240,
              bottom: 140,
              width: 200,
              height: 100,
              x: 40,
              y: 40,
              toJSON: () => ({}),
            }),
          });
        }
      }
    };
    seedDom();

    // 1. North-west resize on an element with inline `margin: 40px` adds +10px to 40px -> 50px.
    fireEvent.click(screen.getByTestId("design-layer-select-shorthand"));
    const nwHandle = screen.getByRole("button", { name: "Resize nw" });
    fireEvent.pointerDown(nwHandle, { clientX: 100, clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(nwHandle, { clientX: 106, clientY: 106, pointerId: 1 });
    fireEvent.pointerUp(nwHandle, { clientX: 106, clientY: 106, pointerId: 1 });

    expect(current.frames[0]?.html).toContain("margin-left: 50px");
    expect(current.frames[0]?.html).toContain("margin-top: 50px");

    // 2. North-west resize on an element whose margin comes only from a stylesheet reads computed margins.
    rerender(
      <DesignStudio
        assetUrls={new Map()}
        block={current}
        onClose={vi.fn()}
        onUpdateBlock={onUpdateBlock}
      />,
    );
    seedDom();
    fireEvent.click(screen.getByTestId("design-layer-select-sheet"));
    const nwHandleSheet = screen.getByRole("button", { name: "Resize nw" });
    fireEvent.pointerDown(nwHandleSheet, { clientX: 100, clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(nwHandleSheet, { clientX: 106, clientY: 106, pointerId: 1 });
    fireEvent.pointerUp(nwHandleSheet, { clientX: 106, clientY: 106, pointerId: 1 });

    expect(current.frames[0]?.html).toContain(
      'data-octant-id="sheet" style="width: 190px; height: 90px; margin-left: 50px; margin-top: 50px"',
    );
  });

  it("preserves CSS units and computed stylesheet offsets when nudging layers with arrow keys", () => {
    const nudgeBlock = decodeCanvasBlock({
      blockId: "arrow-nudge",
      schemaVersion: 32,
      kind: "design",
      title: "Arrow Nudge",
      size: "desktop",
      styles: ".sheet-nudge { margin: 40px 0 0 40px; }",
      frames: [
        {
          frameId: "home",
          title: "Home",
          html: '<section data-octant-id="root"><div data-octant-id="pct" style="margin-left:10%">Percent</div><div class="sheet-nudge" data-octant-id="sheet">Sheet</div><div data-octant-id="abs" style="position:absolute;left:100px">Abs</div></section>',
        },
      ],
    });
    if (nudgeBlock.kind !== "design") throw new Error("Expected design block.");

    let current = nudgeBlock;
    const onUpdateBlock = vi.fn((next: CanvasDesignBlock) => {
      current = next;
    });
    const { container, rerender } = render(
      <DesignStudio
        assetUrls={new Map()}
        block={current}
        onClose={vi.fn()}
        onUpdateBlock={onUpdateBlock}
      />,
    );

    const seedDom = () => {
      const doc = container.querySelector("iframe")?.contentDocument;
      if (doc === null || doc === undefined) return;
      doc.head.innerHTML = "<style>.sheet-nudge { margin: 40px 0 0 40px; }</style>";
      doc.body.innerHTML =
        '<div class="octant-frame"><section data-octant-id="root"><div data-octant-id="pct" style="margin-left:10%">Percent</div><div class="sheet-nudge" data-octant-id="sheet">Sheet</div><div data-octant-id="abs" style="position:absolute;left:100px">Abs</div></section></div>';
    };
    seedDom();

    // 1. Percentage margin-left preserves `%` via calc() on ArrowRight.
    fireEvent.click(screen.getByTestId("design-layer-select-pct"));
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(current.frames[0]?.html).toContain("margin-left: calc(10% + 1px)");

    // 2. Stylesheet margin resolves computed starting margin (40px -> 41px).
    rerender(
      <DesignStudio
        assetUrls={new Map()}
        block={current}
        onClose={vi.fn()}
        onUpdateBlock={onUpdateBlock}
      />,
    );
    seedDom();
    fireEvent.click(screen.getByTestId("design-layer-select-sheet"));
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(current.frames[0]?.html).toContain('data-octant-id="sheet" style="margin-left: 41px"');

    // 3. Positioned element nudges `left` instead of injecting `margin-left`.
    rerender(
      <DesignStudio
        assetUrls={new Map()}
        block={current}
        onClose={vi.fn()}
        onUpdateBlock={onUpdateBlock}
      />,
    );
    seedDom();
    fireEvent.click(screen.getByTestId("design-layer-select-abs"));
    fireEvent.keyDown(window, { key: "ArrowRight", shiftKey: true });
    expect(current.frames[0]?.html).toContain("left: 108px");
  });

  it("preserves and restores an authored inline display value when hiding and showing a layer", () => {
    const flexBlock = decodeCanvasBlock({
      blockId: "visibility-flex",
      schemaVersion: 32,
      kind: "design",
      title: "Visibility Flex",
      size: "desktop",
      frames: [
        {
          frameId: "home",
          title: "Home",
          html: '<section data-octant-id="root"><div aria-label="Flex Row" data-octant-id="row" style="display:flex;gap:12px"><span>A long enough child label that exceeds twenty-eight characters</span></div></section>',
        },
      ],
    });
    if (flexBlock.kind !== "design") throw new Error("Expected design block.");

    let current = flexBlock;
    const onUpdateBlock = vi.fn((next: CanvasDesignBlock) => {
      current = next;
    });
    const { rerender } = render(
      <DesignStudio
        assetUrls={new Map()}
        block={current}
        onClose={vi.fn()}
        onUpdateBlock={onUpdateBlock}
      />,
    );

    // Hide the flex row: display switches to none and authored `flex` is preserved.
    fireEvent.click(screen.getByRole("button", { name: "Hide Flex Row" }));
    expect(current.frames[0]?.html).toContain("display: none");
    expect(current.frames[0]?.html).toContain('data-octant-display="flex"');

    rerender(
      <DesignStudio
        assetUrls={new Map()}
        block={current}
        onClose={vi.fn()}
        onUpdateBlock={onUpdateBlock}
      />,
    );

    // Show the flex row again: authored `display: flex` is restored and stash attribute removed.
    fireEvent.click(screen.getByRole("button", { name: "Show Flex Row" }));
    expect(current.frames[0]?.html).toContain("display: flex");
    expect(current.frames[0]?.html).toContain("gap: 12px");
    expect(current.frames[0]?.html).not.toContain("display: none");
    expect(current.frames[0]?.html).not.toContain("data-octant-display");
  });

  it("scopes inline keyboard shortcuts to the focused Studio editor when multiple designs are open", () => {
    const makeBlock = (blockId: string, title: string, layerId: string) => {
      const block = decodeCanvasBlock({
        blockId,
        schemaVersion: 32,
        kind: "design",
        title,
        size: "desktop",
        frames: [
          {
            frameId: "home",
            title: "Home",
            html: `<section data-octant-id="root"><p data-octant-id="${layerId}">${title} copy</p></section>`,
          },
        ],
      });
      if (block.kind !== "design") throw new Error("Expected design block.");
      return block;
    };

    let leftBlock = makeBlock("left-design", "Left", "left-copy");
    let rightBlock = makeBlock("right-design", "Right", "right-copy");
    const onUpdateLeft = vi.fn((next: CanvasDesignBlock) => {
      leftBlock = next;
    });
    const onUpdateRight = vi.fn((next: CanvasDesignBlock) => {
      rightBlock = next;
    });
    const onUndoLeft = vi.fn();
    const onUndoRight = vi.fn();

    render(
      <div>
        <DesignStudio
          assetUrls={new Map()}
          block={leftBlock}
          canUndo
          mode="inline"
          onClose={vi.fn()}
          onUndo={onUndoLeft}
          onUpdateBlock={onUpdateLeft}
        />
        <DesignStudio
          assetUrls={new Map()}
          block={rightBlock}
          canUndo
          mode="inline"
          onClose={vi.fn()}
          onUndo={onUndoRight}
          onUpdateBlock={onUpdateRight}
        />
      </div>,
    );

    const leftBtn = screen.getByTestId("design-layer-select-left-copy");
    const rightBtn = screen.getByTestId("design-layer-select-right-copy");
    leftBtn.focus();
    fireEvent.click(leftBtn);
    rightBtn.focus();
    fireEvent.click(rightBtn);

    // Focus is in the right Studio: Delete and Cmd+Z affect only the right Studio.
    fireEvent.keyDown(window, { key: "Delete" });
    expect(onUpdateRight).toHaveBeenCalledTimes(1);
    expect(rightBlock.frames[0]?.html).not.toContain("right-copy");
    expect(onUpdateLeft).not.toHaveBeenCalled();
    expect(leftBlock.frames[0]?.html).toContain("left-copy");

    fireEvent.keyDown(window, { key: "z", metaKey: true });
    expect(onUndoRight).toHaveBeenCalledTimes(1);
    expect(onUndoLeft).not.toHaveBeenCalled();
  });

  it("disables interactive resize handles on transformed layers while allowing identity transforms and self-transformed moves", () => {
    const transformedBlock = decodeCanvasBlock({
      blockId: "resize-transform",
      schemaVersion: 32,
      kind: "design",
      title: "Transformed",
      size: "desktop",
      frames: [
        {
          frameId: "home",
          title: "Home",
          html: '<section data-octant-id="root"><div data-octant-id="scaled" style="width:100px;height:50px;transform:scale(2)">Scaled</div><div data-octant-id="centered" style="position:absolute;left:200px;top:40px;width:100px;height:50px;transform:translateX(-50%)">Centered</div><div data-octant-id="matrix-tx" style="width:100px;height:50px;transform:matrix(1, 0, 0, 1, -50, 0)">Matrix</div><div data-octant-id="parent" style="transform:scale(2)"><div data-octant-id="nested" style="width:80px;height:40px">Nested</div></div><div data-octant-id="rotated" style="width:100px;height:50px;transform:rotate(30deg)">Rotated</div><div data-octant-id="identity" style="box-sizing:border-box;width:100px;height:50px;transform:matrix(1, 0, 0, 1, 0, 0)">Identity</div></section>',
        },
      ],
    });
    if (transformedBlock.kind !== "design") throw new Error("Expected design block.");

    let current = transformedBlock;
    const onUpdateBlock = vi.fn((next: CanvasDesignBlock) => {
      current = next;
    });
    const { container } = render(
      <DesignStudio
        assetUrls={new Map()}
        block={current}
        onClose={vi.fn()}
        onUpdateBlock={onUpdateBlock}
      />,
    );

    const doc = container.querySelector("iframe")?.contentDocument;
    if (doc !== null && doc !== undefined) {
      doc.body.innerHTML = `<div class="octant-frame">${current.frames[0]?.html ?? ""}</div>`;
      for (const id of ["scaled", "centered", "matrix-tx", "nested", "rotated", "identity"]) {
        const el = doc.querySelector(`[data-octant-id="${id}"]`);
        if (el !== null) {
          Object.defineProperty(el, "getBoundingClientRect", {
            value: () => ({
              left: 40,
              top: 40,
              right: 140,
              bottom: 90,
              width: 100,
              height: 50,
              x: 40,
              y: 40,
              toJSON: () => ({}),
            }),
          });
        }
      }
    }

    // Any non-identity self or ancestor transform hides interactive resize handles.
    for (const id of ["scaled", "centered", "matrix-tx", "nested", "rotated"]) {
      fireEvent.click(screen.getByTestId(`design-layer-select-${id}`));
      expect(screen.queryByRole("button", { name: "Resize e" })).toBeNull();
    }

    // Identity transform retains resize handles and resizes 1:1.
    fireEvent.click(screen.getByTestId("design-layer-select-identity"));
    const eastIdentity = screen.getByRole("button", { name: "Resize e" });
    // Default zoom is 0.6; dragging clientX by +6 shifts width by +10px (100 -> 110).
    fireEvent.pointerDown(eastIdentity, { clientX: 100, clientY: 50, pointerId: 1 });
    fireEvent.pointerMove(eastIdentity, { clientX: 106, clientY: 50, pointerId: 1 });
    fireEvent.pointerUp(eastIdentity, { clientX: 106, clientY: 50, pointerId: 1 });
    expect(current.frames[0]?.html).toContain("width: 110px");
  });

  it("duplicates a frame with a 128-character id without exceeding the frame id length limit", () => {
    const longId = "a".repeat(128);
    const block = decodeCanvasBlock({
      blockId: "long-frame-id",
      schemaVersion: 32,
      kind: "design",
      title: "Long Frame ID",
      size: "desktop",
      frames: [
        {
          frameId: longId,
          title: "Long Hero",
          html: '<section data-octant-id="root"><h1 data-octant-id="headline">Hello</h1></section>',
        },
      ],
    });
    if (block.kind !== "design") throw new Error("Expected design block.");

    let current = block;
    const onUpdateBlock = vi.fn((next: CanvasDesignBlock) => {
      current = next;
    });
    render(
      <DesignStudio
        assetUrls={new Map()}
        block={current}
        onClose={vi.fn()}
        onUpdateBlock={onUpdateBlock}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Duplicate Long Hero" }));

    expect(onUpdateBlock).toHaveBeenCalledTimes(1);
    expect(current.frames).toHaveLength(2);
    const copyId = String(current.frames[1]?.frameId ?? "");
    expect(copyId.length).toBeGreaterThan(0);
    expect(copyId.length).toBeLessThanOrEqual(128);
    expect(copyId).not.toBe(longId);
  });

  it("ignores Space and Alt artboard shortcuts while focus is inside an inspector input", () => {
    const block = studioFixture();
    render(
      <DesignStudio
        assetUrls={new Map()}
        block={block}
        onClose={vi.fn()}
        onUpdateBlock={vi.fn()}
      />,
    );

    const artboard = screen.getByTestId("design-studio-artboard");
    const frameTitleInput = screen.getByTestId("design-inspector-frame-title");
    frameTitleInput.focus();

    fireEvent.keyDown(frameTitleInput, { key: " ", code: "Space" });
    expect(artboard.getAttribute("data-panning")).toBe("false");

    fireEvent.keyDown(frameTitleInput, { key: "Alt", code: "AltLeft" });
    expect(artboard.getAttribute("data-panning")).toBe("false");

    // Outside editable inputs, Space activates panning as expected.
    frameTitleInput.blur();
    fireEvent.keyDown(window, { key: " ", code: "Space" });
    expect(artboard.getAttribute("data-panning")).toBe("true");
    fireEvent.keyUp(window, { key: " ", code: "Space" });
    expect(artboard.getAttribute("data-panning")).toBe("false");
  });

  it("lets the user clear and retype a frame title before committing on blur or Enter, and reverts if left blank", () => {
    let current = studioFixture();
    const onUpdateBlock = vi.fn((next: CanvasDesignBlock) => {
      current = next;
    });
    const { rerender } = render(
      <DesignStudio
        assetUrls={new Map()}
        block={current}
        onClose={vi.fn()}
        onUpdateBlock={onUpdateBlock}
      />,
    );

    const input = screen.getByTestId<HTMLInputElement>("design-inspector-frame-title");
    // Clearing to empty stays empty while editing and does not immediately snap back.
    fireEvent.change(input, { target: { value: "" } });
    expect(input.value).toBe("");
    expect(onUpdateBlock).not.toHaveBeenCalled();

    // Leaving blank on blur reverts to the saved title without calling onUpdateBlock.
    fireEvent.blur(input);
    expect(input.value).toBe("Hero");
    expect(onUpdateBlock).not.toHaveBeenCalled();

    // Clearing, typing a new title with surrounding whitespace, and pressing Enter commits the trimmed title.
    fireEvent.change(input, { target: { value: "" } });
    fireEvent.change(input, { target: { value: "  Launch Hero  " } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onUpdateBlock).toHaveBeenCalledTimes(1);
    expect(current.frames[0]?.title).toBe("Launch Hero");

    rerender(
      <DesignStudio
        assetUrls={new Map()}
        block={current}
        onClose={vi.fn()}
        onUpdateBlock={onUpdateBlock}
      />,
    );
    expect(screen.getByTestId<HTMLInputElement>("design-inspector-frame-title").value).toBe(
      "Launch Hero",
    );
  });

  it("clears active resize drag state without resizing when pointer capture is cancelled", () => {
    const block = studioFixture();
    const onUpdateBlock = vi.fn();
    const { container } = render(
      <DesignStudio
        assetUrls={new Map()}
        block={block}
        onClose={vi.fn()}
        onUpdateBlock={onUpdateBlock}
      />,
    );

    const doc = container.querySelector("iframe")?.contentDocument;
    if (doc !== null && doc !== undefined) {
      doc.body.innerHTML = `<div class="octant-frame">${block.frames[0]?.html ?? ""}</div>`;
      const headline = doc.querySelector('[data-octant-id="headline"]');
      if (headline !== null) {
        Object.defineProperty(headline, "getBoundingClientRect", {
          value: () => ({
            left: 20,
            top: 20,
            right: 220,
            bottom: 80,
            width: 200,
            height: 60,
            x: 20,
            y: 20,
            toJSON: () => ({}),
          }),
        });
      }
    }

    fireEvent.click(screen.getByTestId("design-layer-select-headline"));
    const eastHandle = screen.getByRole("button", { name: "Resize e" });
    fireEvent.pointerDown(eastHandle, { clientX: 100, clientY: 50, pointerId: 1 });
    fireEvent.pointerMove(eastHandle, { clientX: 130, clientY: 50, pointerId: 1 });
    expect(screen.getByTestId("design-studio-selection-box").getAttribute("data-dragging")).toBe(
      "true",
    );

    fireEvent.pointerCancel(eastHandle, { pointerId: 1 });
    expect(screen.getByTestId("design-studio-selection-box").getAttribute("data-dragging")).toBe(
      "false",
    );
    expect(onUpdateBlock).not.toHaveBeenCalled();
  });

  it("commits inline text only once across Enter and blur, and dismisses inline editing on read-only or external updates", () => {
    const block = studioFixture();
    const onUpdateBlock = vi.fn();
    const { container, rerender } = render(
      <DesignStudio
        assetUrls={new Map()}
        block={block}
        onClose={vi.fn()}
        onUpdateBlock={onUpdateBlock}
      />,
    );

    const seedHitTarget = () => {
      const doc = container.querySelector("iframe")?.contentDocument;
      if (doc === null || doc === undefined) return;
      doc.body.innerHTML = `<div class="octant-frame">${block.frames[0]?.html ?? ""}</div>`;
      const headline = doc.querySelector('[data-octant-id="headline"]');
      if (headline !== null) {
        Object.defineProperty(headline, "getBoundingClientRect", {
          value: () => ({
            left: 20,
            top: 20,
            right: 220,
            bottom: 80,
            width: 200,
            height: 60,
            x: 20,
            y: 20,
            toJSON: () => ({}),
          }),
        });
        Object.defineProperty(doc, "elementFromPoint", {
          configurable: true,
          value: () => headline,
        });
      }
    };
    seedHitTarget();

    // Enter followed by blur commits only once.
    fireEvent.doubleClick(screen.getByTestId("design-studio-overlay-hero"), {
      clientX: 40,
      clientY: 40,
    });
    const inlineInput = screen.getByTestId<HTMLInputElement>("design-studio-inline-text");
    fireEvent.change(inlineInput, { target: { value: "Single Commit" } });
    fireEvent.keyDown(inlineInput, { key: "Enter" });
    fireEvent.blur(inlineInput);
    expect(onUpdateBlock).toHaveBeenCalledTimes(1);

    // Turning readOnly while editing inline closes the editor without committing.
    seedHitTarget();
    fireEvent.doubleClick(screen.getByTestId("design-studio-overlay-hero"), {
      clientX: 40,
      clientY: 40,
    });
    expect(screen.getByTestId("design-studio-inline-text")).toBeTruthy();
    rerender(
      <DesignStudio
        assetUrls={new Map()}
        block={block}
        onClose={vi.fn()}
        onUpdateBlock={onUpdateBlock}
        readOnly
      />,
    );
    expect(screen.queryByTestId("design-studio-inline-text")).toBeNull();
    expect(onUpdateBlock).toHaveBeenCalledTimes(1);

    // External HTML update while editing inline dismisses the stale inline input.
    rerender(
      <DesignStudio
        assetUrls={new Map()}
        block={block}
        onClose={vi.fn()}
        onUpdateBlock={onUpdateBlock}
        readOnly={false}
      />,
    );
    seedHitTarget();
    fireEvent.doubleClick(screen.getByTestId("design-studio-overlay-hero"), {
      clientX: 40,
      clientY: 40,
    });
    expect(screen.getByTestId("design-studio-inline-text")).toBeTruthy();
    const firstFrame = block.frames[0];
    if (firstFrame === undefined) throw new Error("Expected first frame.");
    const updatedBlock: CanvasDesignBlock = {
      ...block,
      frames: [
        {
          ...firstFrame,
          html: '<section data-octant-id="root"><h1 data-octant-id="headline">Remote Title</h1></section>',
        },
      ],
    };
    rerender(
      <DesignStudio
        assetUrls={new Map()}
        block={updatedBlock}
        onClose={vi.fn()}
        onUpdateBlock={onUpdateBlock}
        readOnly={false}
      />,
    );
    expect(screen.queryByTestId("design-studio-inline-text")).toBeNull();
    expect(onUpdateBlock).toHaveBeenCalledTimes(1);
  });

  it("ignores a late Google Font download response after the studio unmounts", async () => {
    type DownloadOutcome = Awaited<ReturnType<DesignFontRuntime["downloadGoogleFont"]>>;
    let finishDownload: ((outcome: DownloadOutcome) => void) | undefined;
    const fontRuntime: DesignFontRuntime = {
      listCatalog: vi.fn(async () => ({
        kind: "ready" as const,
        fonts: [
          {
            family: "Inter",
            category: "sans" as const,
            source: "google-font" as const,
            cached: false,
          },
        ],
      })),
      downloadGoogleFont: vi.fn(
        () =>
          new Promise<DownloadOutcome>((resolve) => {
            finishDownload = resolve;
          }),
      ),
    };
    const onUpdateBlock = vi.fn();
    const { unmount } = render(
      <DesignStudio
        assetUrls={new Map()}
        block={studioFixture()}
        fontRuntime={fontRuntime}
        onClose={vi.fn()}
        onUpdateBlock={onUpdateBlock}
      />,
    );

    const familyButton = await screen.findByRole("button", { name: "Inter" });
    fireEvent.click(familyButton);
    expect(fontRuntime.downloadGoogleFont).toHaveBeenCalledTimes(1);

    unmount();
    await act(async () => {
      finishDownload?.({
        kind: "ready",
        family: "Inter",
        cached: false,
        faces: [
          {
            family: "Inter",
            status: "resolved",
            weight: "400",
            style: "normal",
            mediaType: "font/woff2",
            data: "d09GMg==",
          },
        ],
      });
      await Promise.resolve();
    });

    expect(onUpdateBlock).not.toHaveBeenCalled();
  });

  it("surfaces unavailable status for an added Project .woff2 font instead of reporting success", () => {
    let current = studioFixture();
    const onUpdateBlock = vi.fn((next: CanvasDesignBlock) => {
      current = next;
    });
    const { rerender } = render(
      <DesignStudio
        allowProjectFonts
        assetUrls={new Map()}
        block={current}
        onClose={vi.fn()}
        onUpdateBlock={onUpdateBlock}
      />,
    );

    fireEvent.change(screen.getByLabelText("Project font family"), {
      target: { value: "BrandSans" },
    });
    fireEvent.change(screen.getByLabelText("Project font path"), {
      target: { value: "fonts/missing.woff2" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add Project font" }));

    expect(onUpdateBlock).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("design-font-status").textContent).not.toContain(
      "Added Project font",
    );

    rerender(
      <DesignStudio
        allowProjectFonts
        assetUrls={new Map()}
        block={current}
        onClose={vi.fn()}
        onUpdateBlock={onUpdateBlock}
        resolvedFonts={[
          {
            family: "BrandSans",
            status: "unavailable",
            reason: "missing",
          },
        ]}
      />,
    );

    expect(screen.getByTestId("design-font-status").textContent).toContain("unavailable");
    expect(screen.getByText("BrandSans (unavailable)")).toBeTruthy();

    rerender(
      <DesignStudio
        allowProjectFonts
        assetUrls={new Map()}
        block={current}
        onClose={vi.fn()}
        onUpdateBlock={onUpdateBlock}
        resolvedFonts={[
          { family: "BrandSans", status: "unavailable", reason: "missing", onItsWay: true },
        ]}
      />,
    );
    expect(screen.getByText("BrandSans (not here yet)")).toBeTruthy();
  });

  it("displays external conflict notices and a reload action inside dialog mode", () => {
    const onDiscardReload = vi.fn();
    render(
      <DesignStudio
        assetUrls={new Map()}
        block={studioFixture()}
        externalNotice="Another change arrived while editing."
        mode="dialog"
        onClose={vi.fn()}
        onDiscardReload={onDiscardReload}
        onUpdateBlock={vi.fn()}
      />,
    );

    const notice = screen.getByTestId("design-studio-external-notice");
    expect(notice.textContent).toContain("Another change arrived while editing.");
    fireEvent.click(screen.getByTestId("design-studio-reload-discard"));
    expect(onDiscardReload).toHaveBeenCalledTimes(1);
  });

  it("invokes onSave on Cmd+S and Ctrl+S in both inline and dialog modes while respecting focus and read-only guards", () => {
    const onSaveInline = vi.fn();
    const { rerender } = render(
      <div>
        <button data-testid="outside-button" type="button">
          Outside
        </button>
        <DesignStudio
          assetUrls={new Map()}
          block={studioFixture()}
          mode="inline"
          onSave={onSaveInline}
          onUpdateBlock={vi.fn()}
        />
      </div>,
    );

    // Focus outside inline Studio does not trigger its Cmd+S save handler.
    const outsideButton = screen.getByTestId("outside-button");
    outsideButton.focus();
    fireEvent.keyDown(outsideButton, { key: "s", metaKey: true });
    expect(onSaveInline).not.toHaveBeenCalled();

    // Focus inside inline Studio (including inside an inspector field) flushes save.
    fireEvent.click(screen.getByTestId("design-layer-select-headline"));
    const inspectorText = screen.getByTestId("design-inspector-text");
    inspectorText.focus();
    const inlineCmdS = new KeyboardEvent("keydown", {
      key: "s",
      metaKey: true,
      bubbles: true,
      cancelable: true,
    });
    inspectorText.dispatchEvent(inlineCmdS);
    expect(inlineCmdS.defaultPrevented).toBe(true);
    expect(onSaveInline).toHaveBeenCalledTimes(1);

    // Dialog mode invokes onSave on Ctrl+S as well.
    const onSaveDialog = vi.fn();
    rerender(
      <DesignStudio
        assetUrls={new Map()}
        block={studioFixture()}
        mode="dialog"
        onClose={vi.fn()}
        onSave={onSaveDialog}
        onUpdateBlock={vi.fn()}
      />,
    );
    const dialogCtrlS = new KeyboardEvent("keydown", {
      key: "s",
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(dialogCtrlS);
    expect(dialogCtrlS.defaultPrevented).toBe(true);
    expect(onSaveDialog).toHaveBeenCalledTimes(1);

    // Read-only mode never invokes onSave.
    rerender(
      <DesignStudio
        assetUrls={new Map()}
        block={studioFixture()}
        mode="dialog"
        onClose={vi.fn()}
        onSave={onSaveDialog}
        onUpdateBlock={vi.fn()}
        readOnly
      />,
    );
    fireEvent.keyDown(window, { key: "s", metaKey: true });
    expect(onSaveDialog).toHaveBeenCalledTimes(1);
  });

  it("shows a visible notice when attaching elements via the Comment tool or Inspector and ignores C when attaching is unsupported", () => {
    const onAttach = vi.fn();
    const { rerender } = render(
      <DesignStudio
        assetUrls={new Map()}
        block={studioFixture()}
        mode="dialog"
        onAttachDesignElement={onAttach}
        onClose={vi.fn()}
        onUpdateBlock={vi.fn()}
      />,
    );

    // Pressing C activates Comment tool when attaching is supported and clicking shows a notice.
    fireEvent.keyDown(window, { key: "c" });
    expect(screen.getByTestId("design-studio-artboard")).toHaveAttribute("data-tool", "comment");
    fireEvent.click(screen.getByTestId("design-studio-overlay-hero"));
    expect(onAttach).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("status")).toHaveTextContent("Attached Hero to thread composer");

    // Clicking "Attach layer to thread" in the Inspector also surfaces visible feedback.
    fireEvent.click(screen.getByTestId("design-layer-select-headline"));
    fireEvent.click(screen.getByRole("button", { name: "Attach layer to thread" }));
    expect(onAttach).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("status")).toHaveTextContent(
      "Attached Hero #headline to thread composer",
    );

    // When attaching is unsupported, pressing C must not activate the comment tool.
    rerender(
      <DesignStudio
        assetUrls={new Map()}
        block={studioFixture()}
        mode="dialog"
        onClose={vi.fn()}
        onUpdateBlock={vi.fn()}
      />,
    );
    expect(screen.getByTestId("design-studio-artboard")).toHaveAttribute("data-tool", "select");
    fireEvent.keyDown(window, { key: "c" });
    expect(screen.getByTestId("design-studio-artboard")).toHaveAttribute("data-tool", "select");
  });
});

describe("computeFitView", () => {
  it("keeps a desktop frame inside a narrow pane on first open", () => {
    const pane = { width: 420, height: 640 };
    const { zoom, pan } = computeFitView(pane, { width: 1200, height: 900 });
    expect(pan.x).toBeGreaterThanOrEqual(0);
    expect(pan.x + 1200 * zoom).toBeLessThanOrEqual(pane.width);
    expect(pan.y + 900 * zoom).toBeLessThanOrEqual(pane.height);
  });

  it("keeps a phone frame's foot clear of the floating tools", () => {
    const pane = { width: 1032, height: 912 };
    const { zoom, pan } = computeFitView(pane, { width: 390, height: 844 });
    expect(pan.y + (844 + 32) * zoom).toBeLessThanOrEqual(pane.height - 56);
  });

  it("shows no strip of the next slide beside the one it fits", () => {
    const pane = { width: 640, height: 880 };
    const { zoom, pan } = computeFitView(pane, { width: 1920, height: 1080 }, 0, true);
    expect(pan.x).toBeGreaterThan(0);
    expect(pan.x + (1920 + 48) * zoom).toBeGreaterThanOrEqual(pane.width);
  });

  it("fits a long page to the width and starts at its top", () => {
    const pane = { width: 800, height: 600 };
    const { zoom, pan } = computeFitView(pane, { width: 1200, height: 6000 });
    expect(pan.x + 1200 * zoom).toBeLessThanOrEqual(pane.width);
    expect(zoom).toBeGreaterThan(0.5);
    expect(pan.y).toBe(24);
  });
});
