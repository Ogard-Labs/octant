import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { decodeCanvasBlock, type CanvasDiagramBlock } from "@octant/contracts/canvas";
import { designBriefExample, layoutCanvasDiagram } from "@octant/domain";
import { DiagramBoard, type DiagramBoardLayoutRuntime } from "./DiagramBoard";

function diagram(): CanvasDiagramBlock {
  const block = decodeCanvasBlock({
    schemaVersion: 1,
    blockId: "board-1",
    kind: "diagram",
    nodes: [
      { nodeId: "api", label: "API" },
      { nodeId: "db", label: "Database" },
    ],
    edges: [{ edgeId: "api-db", source: "api", target: "db", label: "reads" }],
  });
  if (block.kind !== "diagram") throw new Error("fixture is not a diagram");
  return block;
}

function nodeElement(label: string): SVGGElement {
  const node = screen.getByLabelText(label);
  if (!(node instanceof SVGGElement)) throw new Error(`${label} is not a board node`);
  return node;
}

function nodeRect(label: string): { readonly x: number; readonly y: number } {
  const rect = nodeElement(label).querySelector("rect");
  return { x: Number(rect?.getAttribute("x")), y: Number(rect?.getAttribute("y")) };
}

describe("DiagramBoard", () => {
  it("draws a node's icon and subtitle and a group inside a group", () => {
    const block = decodeCanvasBlock({
      schemaVersion: 21,
      blockId: "architecture",
      kind: "diagram",
      nodes: [
        { nodeId: "api", label: "API", icon: "service", detail: "Bun on port 3000" },
        { nodeId: "db", label: "Orders", icon: "database", detail: "Postgres 16" },
      ],
      edges: [{ edgeId: "api-db", source: "api", target: "db" }],
      groups: [
        { groupId: "cloud", label: "Cloud", nodeIds: ["api"] },
        { groupId: "data", label: "Data", nodeIds: ["db"], parentGroupId: "cloud" },
      ],
    });
    if (block.kind !== "diagram") throw new Error("fixture is not a diagram");
    const { container } = render(<DiagramBoard block={block} />);

    const orders = nodeElement("Orders");
    expect(orders.querySelector('[data-icon="database"] path')).not.toBeNull();
    expect(screen.getByText("Postgres 16")).toBeTruthy();
    expect(nodeElement("API").querySelector('[data-icon="service"]')).not.toBeNull();
    const frames = [...container.querySelectorAll(".canvas-block__diagram-group[data-group-id]")];
    expect(frames.map((frame) => frame.getAttribute("data-depth"))).toEqual(["1", "2"]);
    const [outer, inner] = frames.map((frame) => frame.querySelector("rect"));
    expect(Number(inner?.getAttribute("x"))).toBeGreaterThan(Number(outer?.getAttribute("x")));
    expect(Number(inner?.getAttribute("y")) + Number(inner?.getAttribute("height"))).toBeLessThan(
      Number(outer?.getAttribute("y")) + Number(outer?.getAttribute("height")),
    );
    // A group's name is drawn after the edges, so an edge into the group never
    // strikes it out.
    const edge = container.querySelector('[data-edge-id="api-db"]');
    if (edge === null) throw new Error("expected the edge");
    expect(
      edge.compareDocumentPosition(screen.getByText("Data")) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("zooms in, out, and fits from the controls and the keyboard", async () => {
    const user = userEvent.setup();
    render(<DiagramBoard block={diagram()} />);
    // The board's own drawing; the zoom buttons carry icons of their own.
    const svg = document.querySelector("svg.canvas-board__svg");
    const initial = svg?.getAttribute("viewBox");

    await user.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(screen.getByText("120%")).toBeInTheDocument();
    expect(svg?.getAttribute("viewBox")).not.toBe(initial);

    await user.click(screen.getByRole("button", { name: "Zoom out" }));
    expect(screen.getByText("100%")).toBeInTheDocument();

    screen.getByRole("group", { name: "Board" }).focus();
    await user.keyboard("+");
    expect(screen.getByText("120%")).toBeInTheDocument();
    await user.keyboard("0");
    expect(screen.getByText("100%")).toBeInTheDocument();
    expect(svg?.getAttribute("viewBox")).toBe(initial);
  });

  it("offers the whole board as a picture, and says so when the window cannot copy one", async () => {
    const user = userEvent.setup();
    render(<DiagramBoard block={diagram()} />);
    await user.click(screen.getByRole("button", { name: "Zoom in" }));
    const copy = screen.getByRole("button", { name: "Copy as PNG" });
    await user.click(copy);
    expect(await screen.findByRole("button", { name: "Not copied" })).toBe(copy);
  });

  it("copies the whole board as a PNG at twice its size, whatever the reader zoomed into", async () => {
    type Items = Readonly<Record<string, Promise<Blob>>>;
    const png = new Blob(["png"], { type: "image/png" });
    const items: Items[] = [];
    class FakeClipboardItem {
      constructor(entry: Items) {
        items.push(entry);
      }
    }
    const sources: string[] = [];
    class FakeImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(value: string) {
        sources.push(value);
        queueMicrotask(() => this.onload?.());
      }
    }
    const canvases: Array<{ readonly width: number; readonly height: number }> = [];
    const painted: Array<{ readonly width: number; readonly height: number }> = [];
    const write = vi.fn(async (_items: ReadonlyArray<FakeClipboardItem>) => {
      await items[0]?.["image/png"];
    });
    const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    const getContext = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, "getContext");
    const toBlob = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, "toBlob");
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { write } });
    Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
      configurable: true,
      value(this: HTMLCanvasElement) {
        canvases.push({ width: this.width, height: this.height });
        return {
          fillStyle: "",
          fillRect: () => undefined,
          drawImage: (_image: unknown, _x: number, _y: number, width: number, height: number) => {
            painted.push({ width, height });
          },
        };
      },
    });
    Object.defineProperty(HTMLCanvasElement.prototype, "toBlob", {
      configurable: true,
      value: (callback: BlobCallback) => callback(png),
    });
    vi.stubGlobal("ClipboardItem", FakeClipboardItem);
    vi.stubGlobal("Image", FakeImage);
    const restore = (target: object, key: string, descriptor: PropertyDescriptor | undefined) => {
      if (descriptor === undefined) Reflect.deleteProperty(target, key);
      else Object.defineProperty(target, key, descriptor);
    };
    try {
      render(<DiagramBoard block={diagram()} />);
      const svg = document.querySelector("svg.canvas-board__svg");
      const fitted = svg?.getAttribute("viewBox");
      fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
      expect(svg?.getAttribute("viewBox")).not.toBe(fitted);

      const copy = screen.getByRole("button", { name: "Copy as PNG" });
      fireEvent.click(copy);
      expect(await screen.findByRole("button", { name: "Copied" })).toBe(copy);
      expect(write).toHaveBeenCalledOnce();
      await expect(items[0]?.["image/png"]).resolves.toBe(png);

      const prefix = "data:image/svg+xml;charset=utf-8,";
      expect(sources[0]?.startsWith(prefix)).toBe(true);
      const markup = decodeURIComponent((sources[0] ?? "").slice(prefix.length));
      // The picture's own tag, read as written: jsdom's serializer repeats the
      // namespace the copy sets, which its XML parser then refuses.
      const root = /^<svg\b[^>]*>/u.exec(markup)?.[0] ?? "";
      const attribute = (name: string) => new RegExp(`\\s${name}="([^"]*)"`, "u").exec(root)?.[1];
      expect(attribute("viewBox")).toBe(fitted);
      expect(markup).toContain("Database");
      const doubled = {
        width: Number(attribute("width")) * 2,
        height: Number(attribute("height")) * 2,
      };
      expect(canvases).toEqual([doubled]);
      expect(painted).toEqual([doubled]);
    } finally {
      vi.unstubAllGlobals();
      restore(navigator, "clipboard", clipboard);
      restore(HTMLCanvasElement.prototype, "getContext", getContext);
      restore(HTMLCanvasElement.prototype, "toBlob", toBlob);
    }
  });

  it("keeps a board read-only when the host offers no layout runtime", () => {
    render(<DiagramBoard block={diagram()} />);
    expect(screen.queryByRole("button", { name: "Database" })).not.toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Board" })).toHaveAttribute("data-editable", "false");
  });

  it("journals a dragged node's new position through the host and keeps it there", async () => {
    const onRevise = vi.fn(async () => ({ kind: "accepted" as const }));
    const runtime: DiagramBoardLayoutRuntime = { onRevise };
    render(<DiagramBoard block={diagram()} layoutRuntime={runtime} />);
    const before = nodeRect("Database");
    const node = nodeElement("Database");

    fireEvent.pointerDown(node, { button: 0, clientX: 100, clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(node, { clientX: 140, clientY: 130, pointerId: 1 });
    fireEvent.pointerUp(node, { clientX: 140, clientY: 130, pointerId: 1 });

    await waitFor(() => expect(onRevise).toHaveBeenCalledTimes(1));
    expect(onRevise).toHaveBeenCalledWith("board-1", [
      { nodeId: "db", x: before.x + 40, y: before.y + 30 },
    ]);
    expect(nodeRect("Database")).toEqual({ x: before.x + 40, y: before.y + 30 });
  });

  it("nudges a focused node with the arrow keys and journals each step", async () => {
    const user = userEvent.setup();
    const onRevise = vi.fn(async () => ({ kind: "accepted" as const }));
    render(<DiagramBoard block={diagram()} layoutRuntime={{ onRevise }} />);
    const before = nodeRect("API");

    screen.getByRole("button", { name: "API" }).focus();
    await user.keyboard("{ArrowRight}");
    await waitFor(() => expect(onRevise).toHaveBeenCalledTimes(1));
    expect(onRevise).toHaveBeenLastCalledWith("board-1", [
      { nodeId: "api", x: before.x + 10, y: before.y },
    ]);
    await user.keyboard("{Shift>}{ArrowDown}{/Shift}");
    await waitFor(() => expect(onRevise).toHaveBeenCalledTimes(2));
    expect(onRevise).toHaveBeenLastCalledWith("board-1", [
      { nodeId: "api", x: before.x + 10, y: before.y + 50 },
    ]);
  });

  it("puts a node back and says why when the host refuses the move", async () => {
    const user = userEvent.setup();
    const onRevise = vi.fn(async () => ({
      kind: "denied" as const,
      message: "The board changed on the host and was reloaded.",
    }));
    render(<DiagramBoard block={diagram()} layoutRuntime={{ onRevise }} />);
    const before = nodeRect("API");

    screen.getByRole("button", { name: "API" }).focus();
    await user.keyboard("{ArrowLeft}");
    expect(await screen.findByRole("alert")).toHaveTextContent(/changed on the host/);
    expect(nodeRect("API")).toEqual(before);
  });
});

describe("DiagramBoard styles", () => {
  function styled(): CanvasDiagramBlock {
    const block = designBriefExample
      .map((entry) => decodeCanvasBlock(entry))
      .find((entry) => entry.blockId === "loop");
    if (block?.kind !== "diagram") throw new Error("fixture is not a diagram");
    return block;
  }

  it("draws each node as its role's shape where the domain layout placed it", () => {
    render(<DiagramBoard block={styled()} />);
    const layout = layoutCanvasDiagram(styled());
    for (const box of layout.nodes) {
      const shape = nodeElement(box.label).querySelector("[data-shape]");
      expect(shape?.getAttribute("data-shape")).toBe(box.shape);
    }
    const decision = nodeElement("Encounter?").querySelector("polygon");
    const fight = layout.nodes.find((box) => box.nodeId === "fight");
    expect(decision?.getAttribute("points")?.split(" ")[0]).toBe(
      `${String((fight?.x ?? 0) + (fight?.width ?? 0) / 2)},${String(fight?.y)}`,
    );
    expect(nodeRect("Start run")).toEqual({
      x: layout.nodes[0]?.x,
      y: layout.nodes[0]?.y,
    });
  });

  it("ends an arrow or dashed edge in a toned arrowhead and leaves a plain line bare", () => {
    const { container } = render(<DiagramBoard block={styled()} />);
    const edges = [...container.querySelectorAll("polyline.canvas-block__diagram-edge")];
    const flee = edges.find((edge) => edge.getAttribute("data-style") === "dashed");
    expect(flee?.getAttribute("data-tone")).toBe("warning");
    const marker = flee?.getAttribute("marker-end") ?? "";
    const id = /url\(#(.+)\)/.exec(marker)?.[1] ?? "";
    expect(container.querySelector(`marker[id="${id}"]`)?.getAttribute("data-tone")).toBe(
      "warning",
    );
    expect(flee?.getAttribute("points")?.split(" ")).toHaveLength(4);
    const { container: plain } = render(<DiagramBoard block={diagram()} />);
    expect(plain.querySelector("polyline")?.getAttribute("marker-end")).toBeNull();
    expect(plain.querySelector("marker")).toBeNull();
  });
});
