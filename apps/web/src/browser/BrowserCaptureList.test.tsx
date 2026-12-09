import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import {
  BrowserAutomationClientFailure,
  type BrowserAutomationClient,
} from "@octant/client-runtime/browser-automation-client";
import type { BrowserCapture, BrowserStep, BrowserThreadId } from "@octant/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WorkspaceContentViewContext } from "../shell/WorkspaceContentView";
import { ThreadActivityRevisionsContext } from "../polling/ThreadActivityRevisions";
import { BrowserCaptureList } from "./BrowserCaptureList";
import { BrowserProofPanel } from "./BrowserProofPanel";
import type { OctantHostBridge } from "../shell/hostBridge";

const threadId = "c1000000-0000-4000-8000-000000000001" as BrowserThreadId;

function capture(index: number, overrides: Partial<BrowserCapture> = {}): BrowserCapture {
  return {
    captureId: `c2000000-0000-4000-8000-00000000000${index}`,
    threadId,
    origin: "https://example.com",
    url: `https://example.com/page-${index}`,
    title: `Page ${index}`,
    hash: "a".repeat(64),
    size: 128,
    mime: "image/png",
    capturedAt: "2026-10-12T09:00:00.000Z",
    ...overrides,
  } as BrowserCapture;
}

function clientWith(captures: ReadonlyArray<BrowserCapture>) {
  const listCaptures = vi.fn(async () => ({ captures }));
  const readCapture = vi.fn(async (input: { readonly captureId: string }) => ({
    captureId: input.captureId,
    dataUrl: "data:image/png;base64,AAAA",
  }));
  return {
    listCaptures,
    readCapture,
    client: { listCaptures, readCapture } as unknown as BrowserAutomationClient,
  };
}

afterEach(() => vi.useRealTimers());

describe("BrowserCaptureList", () => {
  it("shows nothing for a thread that kept no captures", async () => {
    const { client, listCaptures } = clientWith([]);
    render(<BrowserCaptureList client={client} threadId={threadId} />);
    await waitFor(() => expect(listCaptures).toHaveBeenCalled());
    expect(screen.queryByTestId("browser-capture-list")).not.toBeInTheDocument();
    expect(screen.queryByText("Browser captures")).not.toBeInTheDocument();
  });

  it("shows nothing when the host cannot list captures", () => {
    render(<BrowserCaptureList client={{} as BrowserAutomationClient} threadId={threadId} />);
    expect(screen.queryByTestId("browser-capture-list")).not.toBeInTheDocument();
  });

  it("lists captures as the host ordered them with the page title and origin", async () => {
    const { client } = clientWith([capture(2), capture(1, { title: undefined })]);
    render(<BrowserCaptureList client={client} threadId={threadId} />);

    const list = await screen.findByRole("region", { name: "Browser captures" });
    expect(list).toHaveTextContent("Browser captures");
    const items = screen.getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent("Page 2");
    expect(items[0]).toHaveTextContent("https://example.com");
    // A page with no title is named by its origin.
    expect(items[1]).toHaveTextContent("https://example.comhttps://example.com");
    await waitFor(() => expect(screen.getAllByRole("img", { name: /Capture of/ })).toHaveLength(2));
  });

  it("draws the newest 32 captures of a long thread and the rest when asked", async () => {
    const many = Array.from({ length: 40 }, (_, index) =>
      capture(index, {
        captureId: `c2000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}` as never,
      }),
    );
    const { client, readCapture } = clientWith(many);
    render(<BrowserCaptureList client={client} threadId={threadId} />);
    await waitFor(() => expect(screen.getAllByRole("listitem")).toHaveLength(32));
    await waitFor(() => expect(readCapture).toHaveBeenCalledTimes(32));
    await userEvent.setup().click(screen.getByRole("button", { name: "Show all 40 captures" }));
    expect(screen.getAllByRole("listitem")).toHaveLength(40);
    expect(screen.queryByRole("button", { name: /Show all/ })).toBeNull();
  });

  it("names the profile of a capture taken in a signed-in page, and none for a Private page", async () => {
    const { client } = clientWith([capture(2, { profile: { kind: "personal" } }), capture(1)]);
    render(<BrowserCaptureList client={client} threadId={threadId} />);

    await screen.findByRole("region", { name: "Browser captures" });
    const items = screen.getAllByRole("listitem");
    expect(items[0]).toHaveTextContent("https://example.com · Personal profile");
    expect(items[1]).not.toHaveTextContent("profile");
  });

  it("opens the full image in the workspace when a capture is chosen", async () => {
    const open =
      vi.fn<(key: string, title: string, render: (close: () => void) => ReactNode) => void>();
    const { client } = clientWith([capture(1)]);
    render(
      <WorkspaceContentViewContext.Provider value={{ open }}>
        <BrowserCaptureList client={client} threadId={threadId} />
      </WorkspaceContentViewContext.Provider>,
    );

    await userEvent.click(await screen.findByRole("button", { name: "Open capture of Page 1" }));
    expect(open).toHaveBeenCalledWith(
      "browser-capture:c2000000-0000-4000-8000-000000000001",
      "Page 1",
      expect.any(Function),
    );
    const rendered = render(<>{open.mock.calls[0]?.[2](() => undefined)}</>);
    expect(await rendered.findByText("https://example.com/page-1")).toBeVisible();
  });

  it("expands the full image in place when no workspace can hold it", async () => {
    const { client } = clientWith([capture(1)]);
    render(<BrowserCaptureList client={client} threadId={threadId} />);

    await userEvent.click(await screen.findByRole("button", { name: "Open capture of Page 1" }));
    expect(await screen.findByTestId("browser-capture-view")).toHaveTextContent(
      "https://example.com/page-1",
    );
  });

  it("picks up a capture taken after the list first loaded", async () => {
    vi.useFakeTimers();
    const listCaptures = vi
      .fn()
      .mockResolvedValueOnce({ captures: [] })
      .mockResolvedValue({ captures: [capture(1)] });
    const client = {
      listCaptures,
      readCapture: vi.fn(async () => ({ captureId: "x", dataUrl: "data:image/png;base64,AAAA" })),
    } as unknown as BrowserAutomationClient;
    render(<BrowserCaptureList client={client} threadId={threadId} />);
    await act(async () => vi.advanceTimersByTimeAsync(0));
    expect(screen.queryByTestId("browser-capture-list")).not.toBeInTheDocument();

    await act(async () => vi.advanceTimersByTimeAsync(5_000));
    expect(screen.getByTestId("browser-capture-list")).toBeVisible();
  });

  it("stops asking for a thread once the host refuses this window, but retries a transient failure", async () => {
    vi.useFakeTimers();
    const refused = vi
      .fn()
      .mockRejectedValue(new BrowserAutomationClientFailure("unauthorized", "No."));
    render(<BrowserCaptureList client={{ listCaptures: refused } as never} threadId={threadId} />);
    await act(async () => vi.advanceTimersByTimeAsync(20_000));
    expect(refused).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("browser-capture-list")).not.toBeInTheDocument();

    const flaky = vi
      .fn()
      .mockRejectedValueOnce(new BrowserAutomationClientFailure("unavailable", "Down."))
      .mockResolvedValue({ captures: [capture(1)] });
    render(
      <BrowserCaptureList
        client={
          {
            listCaptures: flaky,
            readCapture: vi.fn(async () => ({
              captureId: "x",
              dataUrl: "data:image/png;base64,AAAA",
            })),
          } as never
        }
        threadId={threadId}
      />,
    );
    await act(async () => vi.advanceTimersByTimeAsync(5_000));
    expect(flaky).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId("browser-capture-list")).toBeVisible();
  });

  it("says a capture is unavailable when its picture cannot be read", async () => {
    const { client, readCapture } = clientWith([capture(1)]);
    readCapture.mockRejectedValue(new Error("gone"));
    render(<BrowserCaptureList client={client} threadId={threadId} />);
    expect(await screen.findByRole("img", { name: "Capture is unavailable" })).toBeInTheDocument();
  });

  it("keeps asking the new thread after an old thread's read comes back refused", async () => {
    const otherThreadId = "c1000000-0000-4000-8000-000000000099" as BrowserThreadId;
    let rejectOld!: (error: unknown) => void;
    const oldRead = new Promise<never>((_resolve, reject) => {
      rejectOld = reject;
    });
    const listCaptures = vi
      .fn()
      .mockImplementationOnce(() => oldRead)
      .mockResolvedValue({ captures: [capture(1)] });
    const client = {
      listCaptures,
      readCapture: vi.fn(async () => ({ captureId: "x", dataUrl: "data:image/png;base64,AAAA" })),
    } as unknown as BrowserAutomationClient;
    const revisions = (browserCaptures: number) => (
      <ThreadActivityRevisionsContext.Provider
        value={{
          browserCaptures,
          toolApprovals: 0,
          threadFollowUps: 0,
          threadMessageQueue: 0,
        }}
      >
        <BrowserCaptureList client={client} threadId={otherThreadId} />
      </ThreadActivityRevisionsContext.Provider>
    );
    const view = render(
      <ThreadActivityRevisionsContext.Provider
        value={{
          browserCaptures: 0,
          toolApprovals: 0,
          threadFollowUps: 0,
          threadMessageQueue: 0,
        }}
      >
        <BrowserCaptureList client={client} threadId={threadId} />
      </ThreadActivityRevisionsContext.Provider>,
    );
    await waitFor(() => expect(listCaptures).toHaveBeenCalledTimes(1));

    view.rerender(
      <ThreadActivityRevisionsContext.Provider
        value={{
          browserCaptures: 0,
          toolApprovals: 0,
          threadFollowUps: 0,
          threadMessageQueue: 0,
        }}
      >
        <BrowserCaptureList client={client} threadId={otherThreadId} />
      </ThreadActivityRevisionsContext.Provider>,
    );
    await waitFor(() => expect(listCaptures).toHaveBeenCalledTimes(2));
    await screen.findByTestId("browser-capture-list");

    // The old thread's deferred read comes back refused after its abort; the
    // refusal is for the old thread, so the new thread still answers notices.
    await act(async () => {
      rejectOld(new BrowserAutomationClientFailure("unauthorized", "No."));
      await oldRead.catch(() => undefined);
    });
    view.rerender(revisions(1));
    await waitFor(() => expect(listCaptures).toHaveBeenCalledTimes(3));
    expect(screen.getByTestId("browser-capture-list")).toBeVisible();
  });
});

describe("a kept recording", () => {
  const video = `data:video/webm;base64,${Buffer.from([0x1a, 0x45, 0xdf, 0xa3]).toString("base64")}`;
  const recorded = capture(1, {
    mime: "video/webm",
    size: 4_096,
    recording: { frames: 2, durationMs: 2_500, truncated: "size-limit" },
  });

  function recordingClient(
    captures: ReadonlyArray<BrowserCapture> = [recorded],
    dataUrl = video,
    poster?: string,
  ) {
    const listCaptures = vi.fn(async () => ({ captures }));
    const readCapture = vi.fn(
      async (input: { readonly captureId: string; readonly poster?: true }) => {
        if (input.poster === true) {
          // A recording kept before posters has none: the host answers 404.
          if (poster === undefined) throw new Error("The recording has no poster.");
          return { captureId: input.captureId, dataUrl: poster };
        }
        return { captureId: input.captureId, dataUrl };
      },
    );
    return { listCaptures, readCapture } as unknown as BrowserAutomationClient;
  }

  function videoReads(client: BrowserAutomationClient): number {
    const read = vi.mocked(client.readCapture as never) as unknown as ReturnType<typeof vi.fn>;
    return read.mock.calls.filter(([input]) => (input as { poster?: true }).poster !== true).length;
  }

  let play: ReturnType<typeof vi.spyOn>;
  let pause: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    // The window plays a recording from a blob: address; jsdom makes none.
    Object.assign(URL, {
      createObjectURL: () => "blob:recording",
      revokeObjectURL: () => undefined,
    });
    play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    pause = vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
  });

  afterEach(() => {
    delete document.documentElement.dataset.octantReducedMotion;
    vi.restoreAllMocks();
    Reflect.deleteProperty(URL, "createObjectURL");
    Reflect.deleteProperty(URL, "revokeObjectURL");
  });

  it("marks a recording with a play badge and its length, and reads its video only once opened", async () => {
    const client = recordingClient();
    render(<BrowserCaptureList client={client} threadId={threadId} />);
    const button = await screen.findByRole("button", {
      name: "Play recording of Page 1, 2.5 s",
    });
    expect(button).toBeVisible();
    expect(screen.getByRole("listitem")).toHaveTextContent("2.5 s");
    const thumbnail = await screen.findByLabelText("Recording of Page 1");
    // Kept with no poster, the tile keeps its play mark.
    await waitFor(() =>
      expect(client.readCapture).toHaveBeenCalledWith(
        { threadId, captureId: recorded.captureId, poster: true },
        expect.anything(),
      ),
    );
    expect(thumbnail.tagName).toBe("SPAN");
    expect(screen.queryByText("Capture is unavailable")).toBeNull();
    expect(videoReads(client)).toBe(0);
    expect(play).not.toHaveBeenCalled();
    await userEvent.click(button);
    const view = await screen.findByTestId("browser-capture-view");
    const player = await within(view).findByLabelText("Recording of Page 1");
    expect(player.tagName).toBe("VIDEO");
    expect(player.getAttribute("src")).toBe("blob:recording");
    expect(videoReads(client)).toBe(1);
  });

  it("shows a recording's poster on its tile without reading the video", async () => {
    const poster = "data:image/jpeg;base64,/9j/2Q==";
    const client = recordingClient([recorded], video, poster);
    render(<BrowserCaptureList client={client} threadId={threadId} />);
    const tile = await screen.findByAltText("Recording of Page 1");
    expect(tile.tagName).toBe("IMG");
    expect(tile).toHaveAttribute("src", poster);
    expect(videoReads(client)).toBe(0);
    expect(screen.getByRole("listitem")).toHaveTextContent("2.5 s");
  });

  it("decodes the video natively where the engine can, and to the same bytes where it cannot", async () => {
    const played: Blob[] = [];
    Object.assign(URL, {
      createObjectURL: (blob: Blob) => {
        played.push(blob);
        return "blob:recording";
      },
    });
    const engines = Object.getOwnPropertyDescriptor(Uint8Array, "fromBase64");
    const fromBase64 = vi.fn((text: string) => new Uint8Array(Buffer.from(text, "base64")));
    for (const native of [fromBase64, undefined]) {
      if (native === undefined) Reflect.deleteProperty(Uint8Array, "fromBase64");
      else Object.assign(Uint8Array, { fromBase64: native });
      const { unmount } = render(
        <BrowserCaptureList client={recordingClient()} threadId={threadId} />,
      );
      await userEvent.click(
        await screen.findByRole("button", { name: "Play recording of Page 1, 2.5 s" }),
      );
      await screen.findByTestId("browser-capture-view");
      await waitFor(() => expect(played).toHaveLength(native === undefined ? 2 : 1));
      unmount();
    }
    Reflect.deleteProperty(Uint8Array, "fromBase64");
    if (engines !== undefined) Object.defineProperty(Uint8Array, "fromBase64", engines);
    expect(fromBase64).toHaveBeenCalledOnce();
    for (const blob of played) {
      expect([...new Uint8Array(await blob.arrayBuffer())]).toEqual([0x1a, 0x45, 0xdf, 0xa3]);
    }
  });

  it("shows a video recording still until the person plays it, says how it ended, and stops on request", async () => {
    render(<BrowserCaptureList client={recordingClient()} threadId={threadId} />);
    await userEvent.click(
      await screen.findByRole("button", { name: "Play recording of Page 1, 2.5 s" }),
    );
    const view = await screen.findByTestId("browser-capture-view");
    expect(view).toHaveTextContent("Recording · 2.5 s · 2 frames · stopped at its size limit");
    const player = await within(view).findByLabelText("Recording of Page 1");
    await waitFor(() => expect(play.mock.contexts).toContain(player));
    await userEvent.click(within(view).getByRole("button", { name: "Stop" }));
    expect(pause.mock.contexts).toContain(player);
    expect((player as HTMLVideoElement).currentTime).toBe(0);
  });

  it("waits on the first frame for Play when the person asked for less motion", async () => {
    document.documentElement.dataset.octantReducedMotion = "true";
    render(<BrowserCaptureList client={recordingClient()} threadId={threadId} />);
    await userEvent.click(
      await screen.findByRole("button", { name: "Play recording of Page 1, 2.5 s" }),
    );
    const view = await screen.findByTestId("browser-capture-view");
    const player = await within(view).findByLabelText("Recording of Page 1");
    expect(play.mock.contexts).not.toContain(player);
    expect(within(view).getByRole("button", { name: "Play" })).toBeVisible();
  });

  it("still shows an older animated PNG recording as its first frame", async () => {
    const chunk = (type: string, data: ReadonlyArray<number>) => {
      const out = Buffer.alloc(12 + data.length);
      out.writeUInt32BE(data.length, 0);
      out.write(type, 4, "ascii");
      Buffer.from(data).copy(out, 8);
      return out;
    };
    const animated = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk(
        "IHDR",
        Array.from({ length: 13 }, () => 1),
      ),
      chunk("acTL", [0, 0, 0, 1, 0, 0, 0, 0]),
      chunk("IDAT", [1]),
      chunk("IEND", []),
    ]);
    const older = capture(1, { recording: { frames: 1, durationMs: 250 } });
    render(
      <BrowserCaptureList
        client={recordingClient([older], `data:image/png;base64,${animated.toString("base64")}`)}
        threadId={threadId}
      />,
    );
    const thumbnail = await screen.findByRole("img", { name: "Recording of Page 1" });
    await waitFor(() => expect(thumbnail.getAttribute("src")).toMatch(/^data:image\/png/));
    const shown = Buffer.from(
      (thumbnail.getAttribute("src") ?? "").slice("data:image/png;base64,".length),
      "base64",
    );
    expect(shown.includes("acTL")).toBe(false);
  });

  it("offers to save screenshots and recordings together", async () => {
    render(
      <BrowserProofPanel
        captures={[recorded]}
        client={recordingClient()}
        hostBridge={
          {
            saveBrowserProofScreenshots: vi.fn(async () => ({
              kind: "saved" as const,
              count: 1,
              folderName: "pr-12",
            })),
          } as unknown as OctantHostBridge
        }
        steps={[step(1)]}
        threadId={threadId}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Save screenshots and recordings…" }));
    expect(await screen.findByText("Saved 1 file to “pr-12”.")).toBeVisible();
  });
});

function step(index: number, overrides: Partial<BrowserStep> = {}): BrowserStep {
  return {
    stepId: `c3000000-0000-4000-8000-00000000000${index}`,
    threadId,
    operation: "click",
    origin: "https://example.com",
    path: `/page-${index}`,
    recordedAt: `2026-10-12T09:00:0${index}.000Z`,
    ...overrides,
  } as BrowserStep;
}

describe("Browser proof", () => {
  function proofClient(steps: ReadonlyArray<BrowserStep>, captures: ReadonlyArray<BrowserCapture>) {
    const { client } = clientWith(captures);
    const listSteps = vi.fn(async () => ({ steps }));
    return { client: { ...client, listSteps } as unknown as BrowserAutomationClient, listSteps };
  }

  it("shows a folded panel for a thread that took steps but no screenshot", async () => {
    const { client } = proofClient([step(1), step(2)], []);
    render(<BrowserCaptureList client={client} threadId={threadId} />);

    const panel = await screen.findByRole("region", { name: "Browser proof" });
    expect(panel).toHaveTextContent("Browser proof");
    expect(screen.queryByRole("region", { name: "Browser captures" })).not.toBeInTheDocument();
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Show 2 steps" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
  });

  it("lists the steps as a numbered list with a capture right after the step that took it", async () => {
    const shot = capture(1, {
      capturedAt: "2026-10-12T09:00:02.500Z" as BrowserCapture["capturedAt"],
    });
    const { client } = proofClient(
      [
        step(1, { element: { role: "button", name: "Save" }, changed: "The page's text changed." }),
        step(2, { operation: "screenshot", captureId: shot.captureId }),
        step(3, { failure: "stale" }),
      ],
      [shot],
    );
    render(<BrowserCaptureList client={client} threadId={threadId} />);

    await userEvent.click(await screen.findByRole("button", { name: "Show 3 steps" }));
    const panel = screen.getByRole("region", { name: "Browser proof" });
    const steps = within(panel).getAllByRole("listitem");
    expect(steps).toHaveLength(3);
    expect(steps[0]).toHaveTextContent(
      'click button "Save" on https://example.com/page-1 — The page\'s text changed.',
    );
    expect(steps[1]).toHaveTextContent("screenshot on https://example.com/page-2");
    // The picture belongs to the second step, not the first or the third.
    expect(within(steps[1] as HTMLElement).getByRole("img", { name: /Capture of/ })).toBeVisible();
    expect(within(steps[0] as HTMLElement).queryByRole("img")).not.toBeInTheDocument();
    expect(steps[2]).toHaveTextContent("failed (stale)");
    expect(within(panel).getByRole("list").tagName).toBe("OL");
  });

  it("shows nothing of the proof when the host refuses this window", async () => {
    const { client } = clientWith([]);
    const listSteps = vi
      .fn()
      .mockRejectedValue(new BrowserAutomationClientFailure("unauthorized", "No."));
    render(<BrowserCaptureList client={{ ...client, listSteps } as never} threadId={threadId} />);
    await waitFor(() => expect(listSteps).toHaveBeenCalled());
    expect(screen.queryByRole("region", { name: "Browser proof" })).not.toBeInTheDocument();
  });

  it("saves the screenshots through the desktop app's folder picker, numbered oldest first", async () => {
    const older = capture(1, {
      capturedAt: "2026-10-12T09:00:01.000Z" as BrowserCapture["capturedAt"],
    });
    const newer = capture(2, {
      capturedAt: "2026-10-12T09:00:05.000Z" as BrowserCapture["capturedAt"],
    });
    const { client } = proofClient([step(1)], [newer, older]);
    const saveBrowserProofScreenshots = vi.fn(async () => ({
      kind: "saved" as const,
      count: 2,
      folderName: "pr-12",
    }));
    render(
      <BrowserProofPanel
        captures={[newer, older]}
        client={client}
        hostBridge={{ saveBrowserProofScreenshots } as unknown as OctantHostBridge}
        steps={[step(1)]}
        threadId={threadId}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Save screenshots…" }));
    expect(await screen.findByText("Saved 2 screenshots to “pr-12”.")).toBeVisible();
    expect(saveBrowserProofScreenshots).toHaveBeenCalledWith([
      { fileNumber: 1, dataUrl: "data:image/png;base64,AAAA" },
      { fileNumber: 2, dataUrl: "data:image/png;base64,AAAA" },
    ]);
    const read = vi.mocked(client.readCapture as never) as unknown as ReturnType<typeof vi.fn>;
    expect(read.mock.calls.map(([input]) => (input as { captureId: string }).captureId)).toEqual(
      expect.arrayContaining([older.captureId, newer.captureId]),
    );
  });

  it("offers no save outside the desktop app, such as a paired device's browser", () => {
    const { client } = proofClient([step(1)], [capture(1)]);
    render(
      <BrowserProofPanel
        captures={[capture(1)]}
        client={client}
        hostBridge={undefined}
        steps={[step(1)]}
        threadId={threadId}
      />,
    );
    expect(screen.queryByRole("button", { name: "Save screenshots…" })).not.toBeInTheDocument();
  });

  it("says why a save failed and writes nothing when the person cancels", async () => {
    const { client } = proofClient([step(1)], [capture(1)]);
    const cancel = vi.fn(async () => ({ kind: "cancelled" as const }));
    const view = render(
      <BrowserProofPanel
        captures={[capture(1)]}
        client={client}
        hostBridge={{ saveBrowserProofScreenshots: cancel } as unknown as OctantHostBridge}
        steps={[step(1)]}
        threadId={threadId}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Save screenshots…" }));
    await waitFor(() => expect(cancel).toHaveBeenCalled());
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    view.unmount();

    const failing = vi.fn(async () => {
      throw new Error(
        "A file named browser-check-01.png is already in that folder. Nothing was written.",
      );
    });
    render(
      <BrowserProofPanel
        captures={[capture(1)]}
        client={client}
        hostBridge={{ saveBrowserProofScreenshots: failing } as unknown as OctantHostBridge}
        steps={[step(1)]}
        threadId={threadId}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Save screenshots…" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("already in that folder");
  });
});
