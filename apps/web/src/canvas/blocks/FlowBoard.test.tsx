import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  decodeCanvasBlock,
  type CanvasDefinition,
  type CanvasFlowBlock,
} from "@octant/contracts/canvas";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CanvasDocument } from "../CanvasDocument";
import { FakeMediaRecorder, fakeTabCapture, type FakeTabCapture } from "../tabCapture.test-support";
import {
  TAB_RECORDING_REFUSED,
  TAB_RECORDING_TARGET,
  TAB_RECORDING_UNAVAILABLE,
  type TabCapturePort,
} from "../tabRecording";
import { TAB_RECORDING_CROPPED, TabCaptureContext } from "../TabRecordControls";
import { canvasFixture } from "../test-fixtures";
import { FlowBoard, flowDesignHotspotTarget, linkFlowScreens, retimeFlowEdge } from "./FlowBoard";
import type { DiagramBoardLayoutRuntime } from "./DiagramBoard";

const base = { schemaVersion: canvasFixture.schemaVersion };

const searchMockup = decodeCanvasBlock({
  ...base,
  blockId: "search",
  kind: "mockup",
  device: "phone",
  title: "Search",
  nodes: [
    { nodeId: "window", component: "window", label: "Search" },
    { nodeId: "go", parentId: "window", component: "button", label: "Go" },
  ],
});

const resultsMockup = decodeCanvasBlock({
  ...base,
  blockId: "results",
  kind: "mockup",
  device: "phone",
  title: "Results",
  nodes: [{ nodeId: "window", component: "window", label: "Results" }],
});

const decodedFlow = decodeCanvasBlock({
  ...base,
  blockId: "app-flow",
  kind: "flow",
  title: "Search flow",
  screens: [
    { screenId: "s1", blockId: "search" },
    { screenId: "s2", blockId: "results" },
  ],
  edges: [
    { edgeId: "run", fromScreenId: "s1", toScreenId: "s2", fromNodeId: "go", label: "Run search" },
  ],
});
if (decodedFlow.kind !== "flow") throw new Error("expected a flow block");
const flow: CanvasFlowBlock = decodedFlow;

function document(): CanvasDefinition {
  return { ...canvasFixture, blocks: [searchMockup, resultsMockup, flow] };
}

describe("flow board", () => {
  it("draws the screens it names and the transitions between them", () => {
    render(<CanvasDocument definition={document()} />);
    const section = screen.getByRole("group", { name: "Flow board" });
    expect(section).toHaveAttribute("data-editable", "false");
    const search = within(section).getByLabelText("Search screen");
    const results = within(section).getByLabelText("Results screen");
    expect(search).toBeInTheDocument();
    expect(results).toBeInTheDocument();
    // The outline names each screen and each transition with its hotspot.
    const outline = within(section).getByText("Outline");
    expect(outline).toBeInTheDocument();
    expect(within(section).getByText("Search → Results: Run search (via Go)")).toBeInTheDocument();
  });

  it("never draws a placed screen again at its own position", () => {
    render(<CanvasDocument definition={document()} />);
    // The document reads one flow, not a flow plus two loose mockup blocks.
    expect(screen.queryAllByRole("region", { name: /mockup/ })).toHaveLength(0);
    expect(screen.getAllByRole("group", { name: "Flow board" })).toHaveLength(1);
  });

  it("hands a finished drag to the host", async () => {
    const onRevise = vi.fn<DiagramBoardLayoutRuntime["onRevise"]>(() =>
      Promise.resolve({ kind: "accepted" as const }),
    );
    render(
      <FlowBoard
        block={flow}
        blocks={[searchMockup, resultsMockup]}
        layoutRuntime={{ onRevise }}
      />,
    );
    const search = screen.getByRole("button", { name: "Search screen" });
    fireEvent.pointerDown(search, { button: 0, clientX: 100, clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(search, { clientX: 140, clientY: 130, pointerId: 1 });
    fireEvent.pointerUp(search, { clientX: 140, clientY: 130, pointerId: 1 });
    await waitFor(() => expect(onRevise).toHaveBeenCalledTimes(1));
    const call = onRevise.mock.calls[0];
    expect(String(call?.[0])).toBe("app-flow");
    expect(call?.[1]).toHaveLength(1);
    expect(String(call?.[1]?.[0]?.nodeId)).toBe("s1");
  });

  it("keeps a refused drag out of the document and says why", async () => {
    const onRevise = vi.fn<DiagramBoardLayoutRuntime["onRevise"]>(() =>
      Promise.resolve({
        kind: "denied" as const,
        message: "The board moved on; the drag landed on an older version.",
      }),
    );
    render(
      <FlowBoard
        block={flow}
        blocks={[searchMockup, resultsMockup]}
        layoutRuntime={{ onRevise }}
      />,
    );
    const search = screen.getByRole("button", { name: "Search screen" });
    fireEvent.pointerDown(search, { button: 0, clientX: 100, clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(search, { clientX: 140, clientY: 130, pointerId: 1 });
    fireEvent.pointerUp(search, { clientX: 140, clientY: 130, pointerId: 1 });
    expect(
      await screen.findByText("The board moved on; the drag landed on an older version."),
    ).toBeInTheDocument();
  });

  it("offers a keyboard path for a screen the person can drag", async () => {
    const onRevise = vi.fn<DiagramBoardLayoutRuntime["onRevise"]>(() =>
      Promise.resolve({ kind: "accepted" as const }),
    );
    const user = userEvent.setup();
    render(
      <FlowBoard
        block={flow}
        blocks={[searchMockup, resultsMockup]}
        layoutRuntime={{ onRevise }}
      />,
    );
    screen.getByRole("button", { name: "Search screen" }).focus();
    await user.keyboard("{ArrowRight}");
    await waitFor(() => expect(onRevise).toHaveBeenCalledTimes(1));
    const call = onRevise.mock.calls[0];
    expect(call?.[1]?.[0]?.x).toBe(10);
    expect(call?.[1]?.[0]?.y).toBe(0);
  });

  it("gives a phone design screen its portrait shape instead of a landscape box", () => {
    const phoneDesign = decodeCanvasBlock({
      ...base,
      blockId: "phone-site",
      kind: "design",
      title: "Phone site",
      size: "phone",
      frames: [{ frameId: "home", title: "Home", html: "<h1>Home</h1>" }],
    });
    const decoded = decodeCanvasBlock({
      ...base,
      blockId: "phone-flow",
      kind: "flow",
      title: "Phone flow",
      screens: [{ screenId: "home", blockId: "phone-site", frameId: "home" }],
      edges: [],
    });
    if (decoded.kind !== "flow") throw new Error("expected a flow block");
    const { container } = render(<FlowBoard block={decoded} blocks={[phoneDesign]} />);
    const wrapper = container.querySelector<HTMLElement>(".canvas-flow-board__design-frame");
    const [width, height] = (wrapper?.style.aspectRatio ?? "")
      .split("/")
      .map((part) => Number(part.trim()));
    expect(width).toBeGreaterThan(0);
    expect(height).toBeGreaterThan(width ?? 0);
  });
});

describe("linking flow screens on the board", () => {
  const accepted = () => Promise.resolve({ kind: "accepted" as const });

  function linkRuntime(
    onReviseFlowEdges: NonNullable<DiagramBoardLayoutRuntime["onReviseFlowEdges"]>,
  ): DiagramBoardLayoutRuntime {
    return { onRevise: vi.fn(accepted), onReviseFlowEdges };
  }

  function withEdges(edges: ReadonlyArray<Record<string, unknown>>): CanvasFlowBlock {
    const decoded = decodeCanvasBlock({
      ...base,
      blockId: "app-flow",
      kind: "flow",
      title: "Search flow",
      screens: [
        { screenId: "s1", blockId: "search" },
        { screenId: "s2", blockId: "results" },
      ],
      edges,
    });
    if (decoded.kind !== "flow") throw new Error("expected a flow block");
    return decoded;
  }

  it("links one screen to another from its handle with the keyboard alone", async () => {
    const onReviseFlowEdges =
      vi.fn<NonNullable<DiagramBoardLayoutRuntime["onReviseFlowEdges"]>>(accepted);
    const user = userEvent.setup();
    render(
      <FlowBoard
        block={flow}
        blocks={[searchMockup, resultsMockup]}
        layoutRuntime={linkRuntime(onReviseFlowEdges)}
      />,
    );
    screen.getByRole("button", { name: "Link Results to a screen" }).focus();
    await user.keyboard("{Enter}");
    expect(screen.getByRole("status").textContent).toBe(
      "Link Results to a screen: drop it on one, or choose Link here. Esc cancels.",
    );
    // Choosing starts on the first other screen's Link here.
    const here = screen.getByRole("button", { name: "Link Results to Search" });
    expect(here).toHaveFocus();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(onReviseFlowEdges).toHaveBeenCalledTimes(1));
    const [blockId, edges] = onReviseFlowEdges.mock.calls[0] ?? [];
    expect(String(blockId)).toBe("app-flow");
    expect(
      edges?.map((edge) => [
        String(edge.edgeId),
        String(edge.fromScreenId),
        String(edge.toScreenId),
      ]),
    ).toEqual([
      ["run", "s1", "s2"],
      ["link-1", "s2", "s1"],
    ]);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("ends the choice with Esc and returns to the handle, writing nothing", async () => {
    const onReviseFlowEdges =
      vi.fn<NonNullable<DiagramBoardLayoutRuntime["onReviseFlowEdges"]>>(accepted);
    const user = userEvent.setup();
    render(
      <FlowBoard
        block={flow}
        blocks={[searchMockup, resultsMockup]}
        layoutRuntime={linkRuntime(onReviseFlowEdges)}
      />,
    );
    const handle = screen.getByRole("button", { name: "Link Search to a screen" });
    await user.click(handle);
    expect(screen.getByRole("button", { name: "Link Search to Results" })).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("button", { name: "Link Search to Results" })).toBeNull();
    expect(handle).toHaveFocus();
    expect(onReviseFlowEdges).not.toHaveBeenCalled();
  });

  it("links a handle dragged onto another screen", async () => {
    const onReviseFlowEdges =
      vi.fn<NonNullable<DiagramBoardLayoutRuntime["onReviseFlowEdges"]>>(accepted);
    render(
      <FlowBoard
        block={withEdges([])}
        blocks={[searchMockup, resultsMockup]}
        layoutRuntime={linkRuntime(onReviseFlowEdges)}
      />,
    );
    const results = screen.getByRole("button", { name: "Results screen" });
    // The page's own document: this file's `document()` builds a Canvas.
    Object.defineProperty(window.document, "elementFromPoint", {
      configurable: true,
      value: () => results,
    });
    try {
      const handle = screen.getByRole("button", { name: "Link Search to a screen" });
      fireEvent.pointerDown(handle, { button: 0, clientX: 10, clientY: 10, pointerId: 1 });
      fireEvent.pointerMove(handle, { clientX: 200, clientY: 40, pointerId: 1 });
      expect(screen.getByRole("status")).toBeTruthy();
      fireEvent.pointerUp(handle, { clientX: 200, clientY: 40, pointerId: 1 });
      await waitFor(() => expect(onReviseFlowEdges).toHaveBeenCalledTimes(1));
      const edges = onReviseFlowEdges.mock.calls[0]?.[1];
      expect(edges?.map((edge) => [String(edge.fromScreenId), String(edge.toScreenId)])).toEqual([
        ["s1", "s2"],
      ]);
    } finally {
      Reflect.deleteProperty(window.document, "elementFromPoint");
    }
  });

  it("chooses the motion a link moves in with, a cut writing none, and removes a link", async () => {
    const onReviseFlowEdges =
      vi.fn<NonNullable<DiagramBoardLayoutRuntime["onReviseFlowEdges"]>>(accepted);
    const user = userEvent.setup();
    const block = withEdges([
      { edgeId: "next", fromScreenId: "s1", toScreenId: "s2", transition: "push" },
    ]);
    render(
      <FlowBoard
        block={block}
        blocks={[searchMockup, resultsMockup]}
        layoutRuntime={linkRuntime(onReviseFlowEdges)}
      />,
    );
    const link = screen.getByRole("button", { name: "Link from Search to Results" });
    expect(link).toHaveAttribute("aria-pressed", "false");
    // The head its line ends in, by the tone it is painted with.
    const arrowhead = () => {
      const marker = link.querySelector("[marker-end]")?.getAttribute("marker-end") ?? "";
      const id = /url\(#(.+)\)/.exec(marker)?.[1] ?? "";
      return window.document.querySelector(`marker[id="${id}"]`);
    };
    expect(arrowhead()).toHaveAttribute("data-tone", "neutral");
    // A link is chosen from the keyboard as from the pointer.
    fireEvent.keyDown(link, { key: "Enter" });
    expect(link).toHaveAttribute("aria-pressed", "true");
    // Chosen, its head takes the accent with its line and keeps its size.
    expect(arrowhead()).toHaveAttribute("data-tone", "accent");
    expect(arrowhead()).toHaveAttribute("markerUnits", "userSpaceOnUse");
    const panel = screen.getByRole("group", { name: "Link from Search to Results" });
    await user.click(within(panel).getByRole("combobox", { name: "How Play moves to Results" }));
    await user.click(await screen.findByRole("option", { name: "Cut" }));
    await waitFor(() => expect(onReviseFlowEdges).toHaveBeenCalledTimes(1));
    const cut = onReviseFlowEdges.mock.calls[0]?.[1]?.[0];
    expect(String(cut?.edgeId)).toBe("next");
    expect(cut !== undefined && "transition" in cut).toBe(false);

    await user.click(within(panel).getByRole("button", { name: "Remove link" }));
    await waitFor(() => expect(onReviseFlowEdges).toHaveBeenCalledTimes(2));
    expect(onReviseFlowEdges.mock.calls[1]?.[1]).toEqual([]);
  });

  it("says why the host refused a link and keeps the board as it was", async () => {
    const onReviseFlowEdges = vi.fn<NonNullable<DiagramBoardLayoutRuntime["onReviseFlowEdges"]>>(
      () =>
        Promise.resolve({
          kind: "denied" as const,
          message: "The flow changed on this computer and was reloaded. Link it again.",
        }),
    );
    const user = userEvent.setup();
    render(
      <FlowBoard
        block={flow}
        blocks={[searchMockup, resultsMockup]}
        layoutRuntime={linkRuntime(onReviseFlowEdges)}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Link Results to a screen" }));
    await user.click(screen.getByRole("button", { name: "Link Results to Search" }));
    expect(
      await screen.findByText("The flow changed on this computer and was reloaded. Link it again."),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("canvas-flow-link-panel")).toBeNull();
  });

  it("offers no link handles or link controls where the host cannot write the flow", () => {
    render(
      <FlowBoard
        block={flow}
        blocks={[searchMockup, resultsMockup]}
        layoutRuntime={{ onRevise: vi.fn(accepted) }}
      />,
    );
    expect(screen.queryByRole("button", { name: /to a screen$/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Link from/ })).toBeNull();
  });

  it("selects the flow's own link between two screens rather than writing a second", () => {
    const block = withEdges([
      { edgeId: "link-1", fromScreenId: "s1", toScreenId: "s2" },
      { edgeId: "tap", fromScreenId: "s1", toScreenId: "s2", fromNodeId: "go" },
    ]);
    expect(linkFlowScreens(block, "s1", "s2")).toEqual({ kind: "existing", edgeId: "link-1" });
    const added = linkFlowScreens(block, "s2", "s1");
    expect(added.kind === "added" ? added.edgeId : undefined).toBe("link-2");
    expect(linkFlowScreens(block, "s1", "s1").kind).toBe("refused");
    expect(retimeFlowEdge(block, "link-1", "fade")[0]?.transition).toBe("fade");
    expect(retimeFlowEdge(block, "tap", "push")[0]).toBe(block.edges[0]);
  });
});

describe("flow click-through Play", () => {
  it("opens on the first screen and navigates by a tapped hotspot, then goes Back", async () => {
    const user = userEvent.setup();
    render(<FlowBoard block={flow} blocks={[searchMockup, resultsMockup]} />);
    await user.click(screen.getByRole("button", { name: "Play" }));
    const player = screen.getByRole("dialog", { name: "Playing Search flow" });
    expect(within(player).getByRole("tree", { name: "Search" })).toBeInTheDocument();
    // The hotspot the edge named is the one live control in the drawing.
    const go = await within(player).findByRole("button", { name: "Go" });
    await user.click(go);
    expect(within(player).getByRole("tree", { name: "Results" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Go back" }));
    expect(within(player).getByRole("tree", { name: "Search" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("reaches a hotspot with the keyboard and lists a screen-level transition as Go to", async () => {
    const screenLevelFlow = {
      ...flow,
      edges: [{ edgeId: "open", fromScreenId: "s1", toScreenId: "s2", label: "Open results" }],
    } as never;
    const user = userEvent.setup();
    render(<FlowBoard block={screenLevelFlow} blocks={[searchMockup, resultsMockup]} />);
    await user.click(screen.getByRole("button", { name: "Play" }));
    const player = screen.getByRole("dialog", { name: "Playing Search flow" });
    // A transition without a hotspot waits in the Go to list.
    const open = within(player).getByRole("button", { name: "Open results →" });
    open.focus();
    await user.keyboard("{Enter}");
    expect(within(player).getByRole("tree", { name: "Results" })).toBeInTheDocument();
  });

  it("names a transition's motion on its edge, and moves to its screen with it in Play", async () => {
    const pushed = {
      ...flow,
      edges: [{ ...flow.edges[0]!, transition: "push" as const }],
    } as CanvasFlowBlock;
    const user = userEvent.setup();
    render(<FlowBoard block={pushed} blocks={[searchMockup, resultsMockup]} />);
    const board = screen.getByRole("group", { name: "Flow board" });
    expect(within(board).getByText("Run search · Push")).toHaveAttribute("data-transition", "push");
    expect(
      within(board).getByText("Search → Results: Run search (via Go), Push"),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Play" }));
    const player = screen.getByRole("dialog", { name: "Playing Search flow" });
    const stage = (name: string) =>
      within(player).getByRole("tree", { name }).closest(".canvas-flow-player__screen");
    // The first screen is where Play opens, not a screen it moved to.
    expect(stage("Search")).not.toHaveAttribute("data-transition");
    await user.click(await within(player).findByRole("button", { name: "Go" }));
    expect(stage("Results")).toHaveAttribute("data-transition", "push");
    // Back moves at once.
    await user.click(screen.getByRole("button", { name: "Go back" }));
    expect(stage("Search")).not.toHaveAttribute("data-transition");
  });

  it("moves as a cut in Play when the person asked for reduced motion", async () => {
    const pushed = {
      ...flow,
      edges: [{ ...flow.edges[0]!, transition: "fade" as const }],
    } as CanvasFlowBlock;
    window.document.documentElement.dataset.octantReducedMotion = "true";
    try {
      const user = userEvent.setup();
      render(<FlowBoard block={pushed} blocks={[searchMockup, resultsMockup]} />);
      await user.click(screen.getByRole("button", { name: "Play" }));
      const player = screen.getByRole("dialog", { name: "Playing Search flow" });
      await user.click(await within(player).findByRole("button", { name: "Go" }));
      expect(
        within(player)
          .getByRole("tree", { name: "Results" })
          .closest(".canvas-flow-player__screen"),
      ).not.toHaveAttribute("data-transition");
    } finally {
      delete window.document.documentElement.dataset.octantReducedMotion;
    }
  });

  it("keeps every control inert outside Play", () => {
    render(<FlowBoard block={flow} blocks={[searchMockup, resultsMockup]} />);
    const board = screen.getByRole("group", { name: "Flow board" });
    // The board's screens hold no live hotspot; only Play itself is a button.
    expect(within(board).queryAllByRole("button", { name: "Go" })).toHaveLength(0);
  });
});

describe("recording Play", () => {
  afterEach(() => {
    FakeMediaRecorder.made.length = 0;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  /** Play in a browser whose tab capture the test describes, with a download that goes nowhere. */
  async function play(capture: Pick<FakeTabCapture, "port">) {
    vi.stubGlobal("MediaRecorder", FakeMediaRecorder);
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:recording");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => undefined);
    const user = userEvent.setup();
    render(
      <TabCaptureContext.Provider value={() => capture.port}>
        <FlowBoard block={flow} blocks={[searchMockup, resultsMockup]} />
      </TabCaptureContext.Provider>,
    );
    await user.click(screen.getByRole("button", { name: "Play" }));
    const player = screen.getByRole("dialog", { name: "Playing Search flow" });
    return { click, player, user };
  }

  it("records the player through this tab's capture once the person picks it, and saves the video", async () => {
    const capture = fakeTabCapture();
    const { click, player, user } = await play(capture);
    await user.click(within(player).getByRole("button", { name: "Record" }));
    const stopRecording = await within(player).findByRole("button", { name: "Stop recording" });
    expect(within(player).getByText("Recording")).toBeInTheDocument();
    // Only the stage reaches the video: the crop is the player, not the page.
    expect(capture.cropped).toHaveLength(1);
    expect(capture.cropped[0]).toHaveClass("canvas-flow-player__stage");
    expect(FakeMediaRecorder.made).toHaveLength(1);
    // Moving through the flow is what the recording shows.
    await user.click(await within(player).findByRole("button", { name: "Go" }));
    expect(within(player).getByRole("tree", { name: "Results" })).toBeInTheDocument();
    await user.click(stopRecording);
    expect(await within(player).findByText("Saved Search flow recording.mp4.")).toBeInTheDocument();
    expect(click).toHaveBeenCalledTimes(1);
    expect(capture.tracks.map((track) => track.readyState)).toEqual(["ended"]);
    expect(within(player).getByRole("button", { name: "Record" })).toBeEnabled();
  });

  it.each(["window", "other-tab"] as const)(
    "records nothing, and says so, when the person picks a %s",
    async (picks) => {
      const capture = fakeTabCapture({ picks });
      const { player, user } = await play(capture);
      await user.click(within(player).getByRole("button", { name: "Record" }));
      expect(await within(player).findByText(TAB_RECORDING_REFUSED.notThisTab)).toBeInTheDocument();
      expect(capture.tracks.map((track) => track.readyState)).toEqual(["ended"]);
      expect(FakeMediaRecorder.made).toEqual([]);
    },
  );

  it("records the stage itself with Element Capture, leaving the page unmarked", async () => {
    const capture = fakeTabCapture({ restricts: true });
    const { player, user } = await play(capture);
    await user.click(within(player).getByRole("button", { name: "Record" }));
    const stopRecording = await within(player).findByRole("button", { name: "Stop recording" });
    expect(capture.restricted).toHaveLength(1);
    expect(capture.restricted[0]).toHaveClass("canvas-flow-player__stage");
    expect(capture.restricted[0]).toHaveAttribute(TAB_RECORDING_TARGET);
    expect(capture.cropped).toEqual([]);
    // Nothing drawn over the stage reaches the video, so nothing is hidden.
    expect(window.document.documentElement).not.toHaveAttribute(TAB_RECORDING_CROPPED);
    await user.click(stopRecording);
    await within(player).findByText("Saved Search flow recording.mp4.");
    expect(capture.restricted[0]).not.toHaveAttribute(TAB_RECORDING_TARGET);
  });

  it("marks the page while the crop alone limits the recording, and clears it when it ends", async () => {
    const capture = fakeTabCapture();
    const { player, user } = await play(capture);
    await user.click(within(player).getByRole("button", { name: "Record" }));
    const stopRecording = await within(player).findByRole("button", { name: "Stop recording" });
    expect(capture.cropped).toHaveLength(1);
    expect(window.document.documentElement).toHaveAttribute(TAB_RECORDING_CROPPED);
    await user.click(stopRecording);
    await within(player).findByText("Saved Search flow recording.mp4.");
    expect(window.document.documentElement).not.toHaveAttribute(TAB_RECORDING_CROPPED);
  });

  it("records nothing, and lets the capture go, when Play closes while the capture is being limited", async () => {
    const capture = fakeTabCapture();
    const cropTo = capture.port.cropTo;
    if (cropTo === undefined) throw new Error("expected a crop");
    let cropping: (() => void) | undefined;
    const port: TabCapturePort = {
      ...capture.port,
      cropTo: (track, element) =>
        new Promise<void>((resolve, reject) => {
          cropping = () => void cropTo(track, element).then(resolve, reject);
        }),
    };
    const { player, user } = await play({ port });
    await user.click(within(player).getByRole("button", { name: "Record" }));
    await waitFor(() => expect(cropping).toBeDefined());
    await user.click(within(player).getByRole("button", { name: "Close" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Playing Search flow" })).toBeNull(),
    );
    cropping?.();
    await waitFor(() => expect(capture.tracks.map((track) => track.readyState)).toEqual(["ended"]));
    expect(FakeMediaRecorder.made).toEqual([]);
    expect(window.document.documentElement).not.toHaveAttribute(TAB_RECORDING_CROPPED);
  });

  it("records nothing when the person closes the browser's prompt", async () => {
    const { player, user } = await play(fakeTabCapture({ picks: "nothing" }));
    await user.click(within(player).getByRole("button", { name: "Record" }));
    expect(await within(player).findByText(TAB_RECORDING_REFUSED.dismissed)).toBeInTheDocument();
    expect(FakeMediaRecorder.made).toEqual([]);
  });

  it("offers no Record, and says why under the bar, in a browser that cannot record just the player", async () => {
    const capture = fakeTabCapture({ crops: false });
    const { player } = await play(capture);
    expect(within(player).queryByRole("button", { name: "Record" })).toBeNull();
    expect(within(player).getByTestId("tab-record-note")).toHaveTextContent(
      TAB_RECORDING_UNAVAILABLE.noCrop,
    );
    expect(capture.asked).toEqual([]);
  });
});

describe("design hotspots in a flow", () => {
  it("reads the screen a design frame's own anchor names", () => {
    expect(flowDesignHotspotTarget("#octant-flow:results")).toBe("results");
    expect(flowDesignHotspotTarget("#octant-flow:two-words.v2")).toBe("two-words.v2");
    expect(flowDesignHotspotTarget("#other")).toBeUndefined();
    expect(flowDesignHotspotTarget("")).toBeUndefined();
  });

  it("draws a played design screen same-origin so its anchors can be followed", async () => {
    const design = decodeCanvasBlock({
      ...base,
      blockId: "site",
      kind: "design",
      title: "Site",
      size: "phone",
      frames: [
        { frameId: "home", title: "Home", html: '<a id="go" href="#octant-flow:s2">Go</a>' },
      ],
    });
    const designFlow = decodeCanvasBlock({
      ...base,
      blockId: "app-flow",
      kind: "flow",
      title: "Site flow",
      screens: [
        { screenId: "s1", blockId: "site", frameId: "home" },
        { screenId: "s2", blockId: "results" },
      ],
      edges: [{ edgeId: "go", fromScreenId: "s1", toScreenId: "s2", fromNodeId: "go" }],
    });
    if (designFlow.kind !== "flow") throw new Error("expected a flow");
    const user = userEvent.setup();
    render(<FlowBoard block={designFlow} blocks={[design, resultsMockup]} />);
    await user.click(screen.getByRole("button", { name: "Play" }));
    const player = screen.getByRole("dialog", { name: "Playing Site flow" });
    // The player's frame is the same-origin one; the board's thumbnail behind
    // it stays unsandboxed-origin, as the document drawing always is.
    const frame = within(player).getByTitle("Home, design screen");
    expect(frame).toHaveAttribute("sandbox", "allow-same-origin");
  });
});

describe("following a design screen's anchors in Play", () => {
  const design = decodeCanvasBlock({
    ...base,
    blockId: "site",
    kind: "design",
    title: "Site",
    size: "phone",
    frames: [{ frameId: "home", title: "Home", html: '<a id="go" href="#octant-flow:s2">Go</a>' }],
  });
  const designFlow = decodeCanvasBlock({
    ...base,
    blockId: "app-flow",
    kind: "flow",
    title: "Site flow",
    screens: [
      { screenId: "s1", blockId: "site", frameId: "home" },
      { screenId: "s2", blockId: "results" },
      { screenId: "s3", blockId: "search" },
    ],
    edges: [{ edgeId: "go", fromScreenId: "s1", toScreenId: "s2", fromNodeId: "go" }],
  });
  if (designFlow.kind !== "flow") throw new Error("expected a flow");
  const playedFlow: CanvasFlowBlock = designFlow;

  async function play() {
    const user = userEvent.setup();
    render(<FlowBoard block={playedFlow} blocks={[design, searchMockup, resultsMockup]} />);
    await user.click(screen.getByRole("button", { name: "Play" }));
    const player = screen.getByRole("dialog", { name: "Playing Site flow" });
    const frame = within(player).getByTitle<HTMLIFrameElement>("Home, design screen");
    return { player, frame };
  }

  function navigateFrame(frame: HTMLIFrameElement, hash: string) {
    const window = frame.contentWindow;
    if (window === null) throw new Error("expected the frame's window");
    window.location.hash = hash;
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  }

  it("moves to the screen the anchor's edge declares, after the frame loads", async () => {
    const { player, frame } = await play();
    // The page load replaces the window's listeners in a browser; the player
    // attaches again on load.
    fireEvent.load(frame);
    navigateFrame(frame, "#octant-flow:s2");
    await waitFor(() =>
      expect(within(player).getByRole("tree", { name: "Results" })).toBeInTheDocument(),
    );
  });

  it("ignores an anchor naming a screen no edge from this one reaches", async () => {
    const { player, frame } = await play();
    navigateFrame(frame, "#octant-flow:s3");
    expect(within(player).queryByRole("tree", { name: "Search" })).not.toBeInTheDocument();
    expect(within(player).getByTitle("Home, design screen")).toBeInTheDocument();
  });

  it("lists the design screen's transition in Go to as well", async () => {
    const { player } = await play();
    expect(within(player).getByRole("button", { name: "Continue →" })).toBeInTheDocument();
  });
});

describe("flow callouts", () => {
  it("numbers a callout on its screen and lists the note with the screen's label", () => {
    const annotatedFlow = decodeCanvasBlock({
      ...base,
      blockId: "app-flow",
      kind: "flow",
      title: "Search flow",
      screens: [
        { screenId: "s1", blockId: "search" },
        { screenId: "s2", blockId: "results" },
      ],
      edges: [],
      annotations: [{ nodeId: "s1", note: "Start here; the field is sticky." }],
    });
    if (annotatedFlow.kind !== "flow") throw new Error("expected a flow");
    render(<FlowBoard block={annotatedFlow} blocks={[searchMockup, resultsMockup]} />);
    const board = screen.getByRole("group", { name: "Flow board" });
    // The badge draws on the screen's node: exactly one, beside the note's list.
    expect(screen.getAllByText("1")).toHaveLength(2);
    // The note lists under the board, numbered, with the screen's label.
    const notes = within(board).getByLabelText("Callouts on Search flow");
    expect(within(notes).getByText(/Start here/)).toBeInTheDocument();
    expect(within(notes).getByText("Search")).toBeInTheDocument();
  });
});
