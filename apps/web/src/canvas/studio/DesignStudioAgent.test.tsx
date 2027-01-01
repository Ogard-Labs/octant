import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import {
  CANVAS_SCHEMA_VERSION,
  decodeCanvasBlock,
  type CanvasDesignBlock,
} from "@octant/contracts/canvas";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DesignBlock } from "../blocks/DesignBlock";
import { DesignStudio } from "./DesignStudio";
import { StudioExploreDialog, StudioStartFromDialog } from "./StudioAgentDialogs";
import { DesignStudioHostContext, type DesignStudioHost } from "./designStudioHost";

function design(extra: Record<string, unknown> = {}): CanvasDesignBlock {
  const block = decodeCanvasBlock({
    blockId: "site",
    schemaVersion: CANVAS_SCHEMA_VERSION,
    kind: "design",
    title: "Site",
    size: "desktop",
    frames: [
      {
        frameId: "hero",
        title: "Hero",
        customSize: { width: 1200, height: 800 },
        html: '<section data-octant-id="root"><h1 data-octant-id="headline" style="font-size:48px">Launch</h1><a data-octant-id="cta" href="#pricing">Pricing</a></section>',
      },
      {
        frameId: "pricing",
        title: "Pricing",
        customSize: { width: 1200, height: 800 },
        html: '<section data-octant-id="root"><p data-octant-id="plans">Plans</p></section>',
      },
    ],
    ...extra,
  });
  if (block.kind !== "design") throw new Error("Expected a design block.");
  return block;
}

function running(): CanvasDesignBlock {
  return design({
    runsScript: true,
    frames: [
      {
        frameId: "hero",
        title: "Hero",
        customSize: { width: 1200, height: 800 },
        html: '<section data-octant-id="root"><h1 data-octant-id="headline">Live</h1></section><script>document.body.dataset.ran = "yes";</script>',
      },
    ],
  });
}

function withHost(host: DesignStudioHost, children: ReactNode) {
  return (
    <DesignStudioHostContext.Provider value={host}>{children}</DesignStudioHostContext.Provider>
  );
}

function sandboxes(container: HTMLElement): ReadonlyArray<string> {
  return Array.from(container.querySelectorAll("iframe")).map(
    (frame) => frame.getAttribute("sandbox") ?? "",
  );
}

afterEach(() => {
  cleanup();
});

describe("Design Studio with the agent", () => {
  it("draws a running design without script in Design and hands Run to its own runner", () => {
    const { container } = render(
      <DesignStudio
        assetUrls={new Map()}
        block={running()}
        onUpdateBlock={vi.fn()}
        runView={<div data-testid="runner">Runner</div>}
      />,
    );
    expect(sandboxes(container)).toEqual(["allow-same-origin"]);
    const srcdoc = container.querySelector("iframe")?.getAttribute("srcdoc") ?? "";
    expect(srcdoc).toContain("default-src 'none'");
    expect(srcdoc).not.toContain("script-src");

    fireEvent.click(screen.getByTestId("design-studio-stage-run"));
    expect(screen.getByTestId("design-studio-run").textContent).toContain("Runner");
    expect(container.querySelectorAll("iframe")).toHaveLength(0);
    expect(screen.queryByTestId("design-studio-toolbar")).toBeNull();

    fireEvent.click(screen.getByTestId("design-studio-stage-design"));
    expect(sandboxes(container)).toEqual(["allow-same-origin"]);
    for (const sandbox of sandboxes(container)) {
      expect(sandbox.includes("allow-scripts") && sandbox.includes("allow-same-origin")).toBe(
        false,
      );
    }
  });

  it("offers no Run switch for a static design", () => {
    render(<DesignStudio assetUrls={new Map()} block={design()} onUpdateBlock={vi.fn()} />);
    expect(screen.queryByTestId("design-studio-stage")).toBeNull();
  });

  it("opens a running design in Studio from the Canvas, with Run beside Design", async () => {
    render(<DesignBlock block={running()} editRuntime={{ onUpdateBlock: vi.fn() }} inlineStudio />);
    expect(await screen.findByTestId("design-studio-stage")).toBeTruthy();
    fireEvent.click(screen.getByTestId("design-studio-stage-run"));
    expect(screen.getByTestId("design-studio-run").textContent).toContain("prototype");
  });

  it("shows the frame at each responsive width and writes a style changed there as a media rule", () => {
    let current = design();
    const onUpdateBlock = vi.fn((next: CanvasDesignBlock) => {
      current = next;
    });
    const view = (block: CanvasDesignBlock) => (
      <DesignStudio assetUrls={new Map()} block={block} onUpdateBlock={onUpdateBlock} />
    );
    const { container, rerender } = render(view(current));
    fireEvent.click(screen.getByTestId("design-studio-responsive"));
    expect(container.querySelector('[data-studio-responsive-width="390"]')).not.toBeNull();
    expect(container.querySelector('[data-studio-responsive-width="820"]')).not.toBeNull();
    for (const sandbox of sandboxes(container)) expect(sandbox).toBe("allow-same-origin");

    fireEvent.click(screen.getByRole("button", { name: /Hero · 390 px and narrower/ }));
    expect(screen.getByTestId("design-studio-width-note").textContent).toContain("390 px");
    fireEvent.click(screen.getByTestId("design-layer-select-headline"));
    fireEvent.change(screen.getByTestId("design-inspector-font-size"), {
      target: { value: "28px" },
    });
    rerender(view(current));
    const html = current.frames[0]?.html ?? "";
    expect(html).toContain("data-octant-responsive");
    expect(html).toContain("@media (max-width: 390px)");
    expect(html).toContain("font-size: 28px !important");
    expect(html).toContain('style="font-size:48px"');
  });

  it("sends the picked frame and the prompt to the thread, then clears the picks", async () => {
    let answer: (value: { readonly status: "sent" }) => void = () => undefined;
    const ask = vi.fn(
      () =>
        new Promise<{ readonly status: "sent" }>((resolve) => {
          answer = resolve;
        }),
    );
    render(
      withHost(
        { ask },
        <DesignStudio assetUrls={new Map()} block={design()} onUpdateBlock={vi.fn()} />,
      ),
    );
    fireEvent.click(screen.getByTestId("design-studio-frame-label-hero"), { shiftKey: true });
    expect(screen.getByTestId("design-studio-ask").textContent).toContain("Hero");
    fireEvent.change(screen.getByTestId("design-studio-ask-input"), {
      target: { value: "Make the headline calmer" },
    });
    fireEvent.click(screen.getByTestId("design-studio-ask-send"));
    expect(ask).toHaveBeenCalledWith({
      askId: expect.any(String),
      blockId: "site",
      prompt: "Make the headline calmer",
      picks: [{ kind: "frame", frameId: "hero" }],
      marks: [],
    });
    await act(async () => {
      answer({ status: "sent" });
    });
    await waitFor(() => {
      expect(screen.getByTestId("design-studio-ask").textContent).not.toContain("Hero");
    });
  });

  it("names a layer picked on any frame by its words, and sends the thread its id", () => {
    const ask = vi.fn(async () => ({ status: "sent" as const }));
    const studio = (block: CanvasDesignBlock) =>
      withHost(
        { ask },
        <DesignStudio assetUrls={new Map()} block={block} onUpdateBlock={vi.fn()} />,
      );
    const { container, rerender } = render(studio(design()));
    // The page is laid out as a browser would, so the press lands on a layer.
    const doc = container.querySelector<HTMLIFrameElement>(
      '[data-studio-frame="pricing"] iframe',
    )?.contentDocument;
    if (doc === null || doc === undefined) throw new Error("Expected the pricing frame's page.");
    doc.body.innerHTML = design().frames[1]?.html ?? "";
    Object.defineProperty(doc, "elementFromPoint", {
      value: () => doc.querySelector('[data-octant-id="plans"]'),
    });
    fireEvent.click(screen.getByTestId("design-studio-overlay-pricing"), { shiftKey: true });
    const picked = screen.getByRole("list", { name: "Picked" });
    expect(picked).toHaveTextContent("Text · Plans");

    // The chip follows an edit of the layer it stands for.
    const edited = design();
    rerender(
      studio({
        ...edited,
        frames: edited.frames.map((frame) => ({
          ...frame,
          html: frame.html.replace("Plans", "Three plans"),
        })),
      }),
    );
    expect(picked).toHaveTextContent("Text · Three plans");
    fireEvent.change(screen.getByTestId("design-studio-ask-input"), {
      target: { value: "Shorter" },
    });
    fireEvent.click(screen.getByTestId("design-studio-ask-send"));
    expect(ask).toHaveBeenCalledWith(
      expect.objectContaining({
        picks: [{ kind: "layer", frameId: "pricing", layerId: "plans" }],
      }),
    );
  });

  it("keeps the picks and says why when the thread refuses", async () => {
    const ask = vi.fn(async () => ({
      status: "refused" as const,
      message: "This computer refused the message: thread busy.",
    }));
    render(
      withHost(
        { ask },
        <DesignStudio assetUrls={new Map()} block={design()} onUpdateBlock={vi.fn()} />,
      ),
    );
    fireEvent.click(screen.getByTestId("design-studio-frame-label-pricing"), {
      shiftKey: true,
    });
    fireEvent.change(screen.getByTestId("design-studio-ask-input"), {
      target: { value: "Three plans" },
    });
    fireEvent.click(screen.getByTestId("design-studio-ask-send"));
    expect(await screen.findByText("This computer refused the message: thread busy.")).toBeTruthy();
    expect(screen.getByTestId("design-studio-ask").textContent).toContain("Pricing");
  });

  it("retries an ask the host never answered under the same id, and lets go of it when the ask changes or closes", async () => {
    const ask = vi.fn(async (_request: { readonly askId: string; readonly prompt: string }) => ({
      status: "refused" as const,
      message: "This computer did not confirm the message.",
      unconfirmed: true as const,
    }));
    const forgetAsk = vi.fn();
    render(
      withHost(
        { ask, forgetAsk },
        <DesignStudio assetUrls={new Map()} block={design()} onUpdateBlock={vi.fn()} />,
      ),
    );
    fireEvent.click(screen.getByTestId("design-studio-frame-label-hero"), { shiftKey: true });
    const input = screen.getByTestId("design-studio-ask-input");
    const press = async (times: number) => {
      fireEvent.click(screen.getByTestId("design-studio-ask-send"));
      await waitFor(() => {
        expect(ask).toHaveBeenCalledTimes(times);
        expect(screen.getByTestId("design-studio-ask-send")).not.toBeDisabled();
      });
    };
    fireEvent.change(input, { target: { value: "Calmer" } });
    await press(1);
    await press(2);
    const [first, retry] = ask.mock.calls.map(([request]) => request.askId);
    expect(retry).toBe(first);
    expect(forgetAsk).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: "Calmer still" } });
    await press(3);
    const changed = ask.mock.calls[2]?.[0].askId;
    expect(changed).not.toBe(first);
    expect(forgetAsk).toHaveBeenCalledWith(first);

    fireEvent.click(screen.getByRole("button", { name: "Close Ask" }));
    expect(forgetAsk).toHaveBeenLastCalledWith(changed);
  });

  it("asks for a critique from the agent menu and says where the findings arrive", async () => {
    const user = userEvent.setup();
    const critique = vi.fn(async () => ({ status: "sent" as const }));
    render(
      withHost(
        { critique },
        <DesignStudio assetUrls={new Map()} block={design()} onUpdateBlock={vi.fn()} />,
      ),
    );
    await user.click(screen.getByRole("button", { name: "Agent" }));
    await user.click(await screen.findByRole("menuitem", { name: "Critique" }));
    expect(critique).toHaveBeenCalledWith({ blockId: "site", frameIds: [] });
    expect(await screen.findByText(/arrive as comments on the layers/)).toBeTruthy();
  });

  it("inserts a page section after the selected layer from Assets", () => {
    let current = design();
    const onUpdateBlock = vi.fn((next: CanvasDesignBlock) => {
      current = next;
    });
    render(<DesignStudio assetUrls={new Map()} block={current} onUpdateBlock={onUpdateBlock} />);
    fireEvent.click(screen.getByTestId("design-layer-select-headline"));
    fireEvent.click(screen.getByRole("tab", { name: "Assets" }));
    fireEvent.click(screen.getByTestId("design-studio-section-hero"));
    const html = current.frames[0]?.html ?? "";
    expect(html).toContain("oct-hero");
    expect(html.indexOf("oct-hero")).toBeGreaterThan(html.indexOf("Launch"));
    expect(html.indexOf("oct-hero")).toBeLessThan(html.indexOf('data-octant-id="cta"'));
  });

  it("makes a component from a layer, places an instance, and detaches one", () => {
    let current = design();
    const onUpdateBlock = vi.fn((next: CanvasDesignBlock) => {
      current = next;
    });
    const studio = () => (
      <DesignStudio assetUrls={new Map()} block={current} onUpdateBlock={onUpdateBlock} />
    );
    const view = render(studio());
    fireEvent.click(screen.getByTestId("design-layer-select-cta"));
    fireEvent.click(screen.getByRole("tab", { name: "Assets" }));
    fireEvent.change(screen.getByTestId("design-studio-component-name"), {
      target: { value: "Link button" },
    });
    fireEvent.click(screen.getByTestId("design-studio-make-component"));
    expect(current.components?.[0]).toMatchObject({
      componentId: "link-button",
      name: "Link button",
      html: '<a href="#pricing">Pricing</a>',
    });
    expect(current.frames[0]?.html).toContain(
      '<a href="#pricing" data-octant-id="cta" data-octant-component="link-button">',
    );
    view.rerender(studio());
    expect(screen.getByTestId("design-studio-instance-note").textContent).toContain(
      "This layer is an instance of Link button.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Place Link button" }));
    expect(current.frames[0]?.html).toContain(
      '<a href="#pricing" data-octant-id="link-button-1" data-octant-component="link-button">Pricing</a>',
    );
    view.rerender(studio());
    fireEvent.click(screen.getByTestId("design-layer-select-cta"));
    fireEvent.click(screen.getByTestId("design-studio-detach-instance"));
    expect(current.frames[0]?.html).toContain(
      '<a href="#pricing" data-octant-id="cta">Pricing</a>',
    );
    expect(current.frames[0]?.html).toContain(
      'data-octant-id="link-button-1" data-octant-component',
    );
  });

  it("asks the agent for a design system component after the selected layer", async () => {
    const add = vi.fn(async () => ({ status: "sent" as const }));
    render(
      withHost(
        {
          systemComponents: {
            systemName: "Acme",
            components: [{ id: "card", name: "Card", states: [], props: [] }],
            add,
          },
        },
        <DesignStudio assetUrls={new Map()} block={design()} onUpdateBlock={vi.fn()} />,
      ),
    );
    fireEvent.click(screen.getByTestId("design-layer-select-headline"));
    fireEvent.click(screen.getByRole("tab", { name: "Assets" }));
    fireEvent.click(screen.getByRole("button", { name: "Ask the agent to add Card" }));
    expect(add).toHaveBeenCalledWith({
      blockId: "site",
      frameId: "hero",
      componentId: "card",
      afterLayerId: "headline",
    });
    expect(await screen.findByText(/Asked the agent for Card/)).toBeTruthy();
  });

  it("counts what a section lists, and says nothing of one that is empty", () => {
    render(<DesignStudio assetUrls={new Map()} block={design()} onUpdateBlock={vi.fn()} />);
    fireEvent.click(screen.getByRole("tab", { name: "Prototype" }));
    const panel = screen.getByRole("tabpanel", { name: "Prototype" });
    expect(within(panel).getByText("Links in this frame").parentElement).toHaveTextContent(
      /^Links in this frame1$/,
    );
    fireEvent.click(screen.getByRole("tab", { name: "Assets" }));
    expect(screen.getByText("Components").parentElement).toHaveTextContent(/^Components$/);
  });

  it("lists the links that move between frames in Prototype", () => {
    render(<DesignStudio assetUrls={new Map()} block={design()} onUpdateBlock={vi.fn()} />);
    fireEvent.click(screen.getByRole("tab", { name: "Prototype" }));
    expect(screen.getByRole("button", { name: "Link · Pricing → Pricing" })).toBeTruthy();
  });

  it("sets the motion a link enters its frame with, and names it on that frame, in Prototype", async () => {
    const user = userEvent.setup();
    let current = design();
    const onUpdateBlock = vi.fn((next: CanvasDesignBlock) => {
      current = next;
    });
    const { rerender } = render(
      <DesignStudio assetUrls={new Map()} block={current} onUpdateBlock={onUpdateBlock} />,
    );
    fireEvent.click(screen.getByTestId("design-layer-select-cta"));
    fireEvent.click(screen.getByRole("tab", { name: "Prototype" }));
    expect(screen.queryByTestId("design-studio-entrance-pricing")).toBeNull();
    await user.click(screen.getByRole("combobox", { name: "How Play moves to Pricing" }));
    await user.click(await screen.findByRole("option", { name: "Push" }));
    expect(current.frames[0]?.html).toMatch(/href="#pricing"[^>]*data-octant-transition="push"/);

    rerender(<DesignStudio assetUrls={new Map()} block={current} onUpdateBlock={onUpdateBlock} />);
    expect(screen.getByRole("button", { name: "Link · Pricing → Pricing · Push" })).toBeTruthy();
    expect(screen.getByTestId("design-studio-entrance-pricing").textContent).toBe("Push in");

    await user.click(screen.getByRole("combobox", { name: "How Play moves to Pricing" }));
    await user.click(await screen.findByRole("option", { name: "Cut" }));
    expect(current.frames[0]?.html).not.toContain("data-octant-transition");
    expect(current.frames[0]?.html).toContain('href="#pricing"');
  });

  it("links the selected layer to the frame chosen from its handle, and Esc ends the choice", () => {
    let current = design();
    const onUpdateBlock = vi.fn((next: CanvasDesignBlock) => {
      current = next;
    });
    const { container } = render(
      <DesignStudio assetUrls={new Map()} block={current} onUpdateBlock={onUpdateBlock} />,
    );
    // The page is laid out as a browser would, so the selected layer has a box.
    const doc = container.querySelector<HTMLIFrameElement>(
      '[data-studio-frame="hero"] iframe',
    )?.contentDocument;
    if (doc === null || doc === undefined) throw new Error("Expected the hero frame's page.");
    doc.body.innerHTML = `<div class="octant-frame">${current.frames[0]?.html ?? ""}</div>`;
    const headline = doc.querySelector('[data-octant-id="headline"]');
    if (headline === null) throw new Error("Expected the headline.");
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
    fireEvent.click(screen.getByTestId("design-layer-select-headline"));
    // Outside Prototype the layer carries no link handle.
    expect(screen.queryByTestId("design-studio-connect-handle")).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: "Prototype" }));

    const handle = screen.getByRole("button", { name: /^Link to a frame: Heading/ });
    fireEvent.click(handle);
    expect(handle.getAttribute("aria-pressed")).toBe("true");
    expect(
      screen.getByText(/^“Heading.*”: drop the link on a frame, or choose Link here/),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Link to Pricing" })).toBeTruthy();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("button", { name: "Link to Pricing" })).toBeNull();
    expect(onUpdateBlock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: /^Link to a frame: Heading/ }));
    fireEvent.click(screen.getByRole("button", { name: "Link to Pricing" }));
    expect(current.frames[0]?.html).toMatch(/data-octant-id="headline-link"[^>]*href="#pricing"/);
    expect(screen.queryByRole("button", { name: "Link to Pricing" })).toBeNull();
  });

  it("lists the Canvas's pages and opens the one chosen", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    const onAdd = vi.fn();
    render(
      withHost(
        {
          pages: {
            list: [
              { blockId: "site", title: "Site", runsScript: false },
              { blockId: "proto", title: "Prototype", runsScript: true },
            ],
            activeBlockId: "site",
            onSelect,
            onAdd,
          },
        },
        <DesignStudio assetUrls={new Map()} block={design()} onUpdateBlock={vi.fn()} />,
      ),
    );
    expect(screen.getByTestId("design-studio-pages").textContent).toBe("Page 1 of 2");
    await user.click(screen.getByRole("button", { name: "Pages, Site open" }));
    await user.click(await screen.findByRole("menuitemradio", { name: "Prototype" }));
    expect(onSelect).toHaveBeenCalledWith("proto");
    await user.click(screen.getByRole("button", { name: "Pages, Site open" }));
    await user.click(await screen.findByRole("menuitem", { name: "New page" }));
    expect(onAdd).toHaveBeenCalledOnce();
  });

  it("copies the open frame as a PNG and opens Export on it from Hand off", async () => {
    const user = userEvent.setup();
    const copyFrame = vi.fn(async () => "Copied Hero as a PNG.");
    const exportFrames = vi.fn();
    render(
      withHost(
        { copyFrame, exportFrames },
        <DesignStudio assetUrls={new Map()} block={design()} onUpdateBlock={vi.fn()} />,
      ),
    );
    await user.click(screen.getByRole("button", { name: "Hand off" }));
    await user.click(await screen.findByRole("menuitem", { name: "Copy as PNG" }));
    expect(copyFrame).toHaveBeenCalledWith({ blockId: "site", frameId: "hero" });
    expect(await screen.findByText("Copied Hero as a PNG.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Hand off" }));
    await user.click(await screen.findByRole("menuitem", { name: "Export this frame…" }));
    expect(exportFrames).toHaveBeenCalledWith({ blockId: "site", frameIds: ["hero"] });
  });

  it("sends the design to a paired phone from Hand off", async () => {
    const user = userEvent.setup();
    const sendToPhone = vi.fn();
    render(
      withHost(
        { sendToPhone },
        <DesignStudio assetUrls={new Map()} block={design()} onUpdateBlock={vi.fn()} />,
      ),
    );
    await user.click(screen.getByRole("button", { name: "Hand off" }));
    await user.click(await screen.findByRole("menuitem", { name: "Continue on phone…" }));
    expect(sendToPhone).toHaveBeenCalledWith({ blockId: "site" });
  });

  it("chooses no frames of a running design to export, since it exports whole", async () => {
    const user = userEvent.setup();
    render(
      withHost(
        { copyFrame: vi.fn(async () => ""), exportFrames: vi.fn() },
        <DesignStudio
          assetUrls={new Map()}
          block={running()}
          onUpdateBlock={vi.fn()}
          runView={<div />}
        />,
      ),
    );
    await user.click(screen.getByRole("button", { name: "Hand off" }));
    expect(await screen.findByRole("menuitem", { name: "Copy as PNG" })).toBeTruthy();
    expect(screen.queryByRole("menuitem", { name: "Export this frame…" })).toBeNull();
  });

  it("offers no frame picture or frame export for a document-size design, which exports whole", async () => {
    const user = userEvent.setup();
    render(
      withHost(
        { copyFrame: vi.fn(async () => ""), exportFrames: vi.fn() },
        <DesignStudio
          assetUrls={new Map()}
          block={design({ size: "document" })}
          onUpdateBlock={vi.fn()}
        />,
      ),
    );
    await user.click(screen.getByRole("button", { name: "Hand off" }));
    expect(await screen.findByRole("menuitem", { name: "Print this frame…" })).toBeTruthy();
    expect(screen.queryByRole("menuitem", { name: "Copy as PNG" })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "Export this frame…" })).toBeNull();
  });

  it("offers no agent menu where the Canvas cannot reach its thread", () => {
    render(<DesignStudio assetUrls={new Map()} block={design()} onUpdateBlock={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Agent" })).toBeNull();
    expect(screen.queryByTestId("design-studio-ask")).toBeNull();
  });

  it("keeps Recreate disabled until a valid picture path is entered", async () => {
    const user = userEvent.setup();
    const onStart = vi.fn(async () => ({ status: "sent" as const }));
    render(<StudioStartFromDialog onClose={vi.fn()} onStart={onStart} />);

    const submit = screen.getByRole("button", { name: "Recreate" });
    const input = screen.getByRole("textbox", { name: "Path in the Project" });
    expect(submit).toBeDisabled();

    await user.type(input, "../outside.png");
    expect(submit).toBeDisabled();
    expect(screen.getByText("Name the picture by its path inside the Project.")).toBeVisible();

    await user.clear(input);
    await user.type(input, "screens/home.png");
    expect(submit).toBeEnabled();
    await user.click(submit);
    expect(onStart).toHaveBeenCalledWith({ kind: "project-file", path: "screens/home.png" }, "");
  });

  it("surfaces duplicate direction names in Explore even while another brief is still empty", () => {
    render(<StudioExploreDialog onClose={vi.fn()} onStart={vi.fn()} providerGroups={[]} />);

    const secondName = screen.getByRole("textbox", { name: "Direction 2 name" });
    const submit = screen.getByRole("button", { name: "Explore 2 directions" });
    expect(submit).toBeDisabled();

    fireEvent.change(secondName, { target: { value: "Calm" } });
    expect(screen.getByText("Give each direction its own name.")).toBeVisible();
    expect(submit).toBeDisabled();
  });
});
