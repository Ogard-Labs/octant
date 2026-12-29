import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  clearInteractionMarks,
  readInteractionMarks,
  traceThreadSwitchReady,
} from "../polling/interactionTrace";
import { threadPaneActions } from "./threadPaneActions";

const threadA = "10000000-0000-4000-8000-00000000000a";
const threadB = "10000000-0000-4000-8000-00000000000b";

function stubFrames() {
  const frames: Array<FrameRequestCallback> = [];
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    frames.push(callback);
    return frames.length;
  });
  vi.stubGlobal("cancelAnimationFrame", () => {});
  return () => {
    const pending = frames.splice(0);
    for (const callback of pending) callback(performance.now());
  };
}

describe("thread switch readiness tracing", () => {
  afterEach(() => {
    delete (globalThis as { __OCTANT_PERF_TRACE?: boolean }).__OCTANT_PERF_TRACE;
    clearInteractionMarks();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("distinguishes selection from visible thread transcript, painted frame, and usable composer across delayed double switches", async () => {
    (globalThis as { __OCTANT_PERF_TRACE?: boolean }).__OCTANT_PERF_TRACE = true;
    const flush = stubFrames();

    const opened: Array<string> = [];
    const actions = threadPaneActions({
      controller: {
        openThread: vi.fn(async (_mode, target) => {
          opened.push(String(target.id));
          return true;
        }),
        pinInPane: vi.fn(async () => {}),
      },
      rows: {
        chat: [],
        work: [],
        code: [
          { threadId: threadA, title: "Thread A" },
          { threadId: threadB, title: "Thread B" },
        ],
      },
      wakeIfDue: { chat: () => {}, work: () => {}, code: () => {} },
      readIfInFront: { chat: () => {}, work: () => {}, code: () => {} },
      closeWorkspaceReaders: () => {},
    });

    const { rerender } = render(
      <section className="workspace-pane" data-active="true" data-pane-thread-id={threadA}>
        <div aria-busy="true" data-transcript-window="" />
        <textarea aria-label="Message" className="composer-input" disabled />
      </section>,
    );

    // Select Thread A, then rapidly switch to Thread B before Thread A's delayed response arrives.
    actions.selectThread("code", threadA);
    actions.selectThread("code", threadB);
    expect(opened).toEqual([threadA, threadB]);

    // Delayed response for Thread A finishes rendering: must NOT emit thread-switch-ready.
    rerender(
      <section className="workspace-pane" data-active="true" data-pane-thread-id={threadA}>
        <div data-transcript-window="">
          <div data-transcript-row="">Delayed reply for Thread A</div>
        </div>
        <textarea aria-label="Message" className="composer-input" />
      </section>,
    );
    flush();
    flush();
    expect(readInteractionMarks().some((mark) => mark.name === "thread-switch-ready")).toBe(false);

    // Thread B is selected, but transcript rows have not rendered and composer is disabled.
    rerender(
      <section className="workspace-pane" data-active="true" data-pane-thread-id={threadB}>
        <div data-transcript-window="" />
        <textarea aria-label="Message" className="composer-input" disabled />
      </section>,
    );
    flush();
    flush();
    expect(readInteractionMarks().some((mark) => mark.name === "thread-switch-ready")).toBe(false);

    // Thread B renders transcript rows while pane is still covered by aria-hidden.
    rerender(
      <section
        aria-hidden="true"
        className="workspace-pane"
        data-active="true"
        data-pane-thread-id={threadB}
      >
        <div data-transcript-window="">
          <div data-transcript-row="">Covered reply for Thread B</div>
        </div>
        <textarea aria-label="Message" className="composer-input" />
      </section>,
    );
    flush();
    flush();
    expect(readInteractionMarks().some((mark) => mark.name === "thread-switch-ready")).toBe(false);

    // Thread B sits inside a [hidden] ancestor (e.g. Settings covering the workspace).
    rerender(
      <div hidden>
        <section className="workspace-pane" data-active="true" data-pane-thread-id={threadB}>
          <div data-transcript-window="">
            <div data-transcript-row="">Hidden workspace reply for Thread B</div>
          </div>
          <textarea aria-label="Message" className="composer-input" />
        </section>
      </div>,
    );
    flush();
    flush();
    expect(readInteractionMarks().some((mark) => mark.name === "thread-switch-ready")).toBe(false);

    // Pane itself is visible, but the transcript/composer panel is [hidden] under a local view.
    rerender(
      <section className="workspace-pane" data-active="true" data-pane-thread-id={threadB}>
        <div hidden>
          <div data-transcript-window="">
            <div data-transcript-row="">Hidden transcript panel for Thread B</div>
          </div>
          <textarea aria-label="Message" className="composer-input" />
        </div>
      </section>,
    );
    flush();
    flush();
    expect(readInteractionMarks().some((mark) => mark.name === "thread-switch-ready")).toBe(false);

    // Thread B becomes active and visible with transcript + usable composer:
    // First frame observes readiness but defers marking until the next painted frame.
    rerender(
      <section className="workspace-pane" data-active="true" data-pane-thread-id={threadB}>
        <div data-transcript-window="">
          <div data-transcript-row="">Current reply for Thread B</div>
        </div>
        <textarea aria-label="Message" className="composer-input" />
      </section>,
    );
    expect(screen.getByText("Current reply for Thread B")).toBeVisible();
    expect(screen.getByRole("textbox", { name: "Message" })).toBeEnabled();
    flush();
    expect(readInteractionMarks().some((mark) => mark.name === "thread-switch-ready")).toBe(false);

    // Second animation frame confirms the painted frame and emits thread-switch-ready.
    flush();
    await waitFor(() =>
      expect(readInteractionMarks().filter((mark) => mark.name === "thread-switch-ready")).toEqual([
        expect.objectContaining({
          layer: "renderer",
          name: "thread-switch-ready",
          threadId: threadB,
        }),
      ]),
    );

    // Explicitly starting a watch while tracing is disabled records nothing extra.
    delete (globalThis as { __OCTANT_PERF_TRACE?: boolean }).__OCTANT_PERF_TRACE;
    clearInteractionMarks();
    traceThreadSwitchReady(threadB);
    flush();
    flush();
    expect(readInteractionMarks()).toEqual([]);
  });

  it("never emits a ready mark once the deadline has expired", () => {
    (globalThis as { __OCTANT_PERF_TRACE?: boolean }).__OCTANT_PERF_TRACE = true;
    const flush = stubFrames();
    let now = 1_000;
    vi.spyOn(performance, "now").mockImplementation(() => now);

    render(
      <section className="workspace-pane" data-active="true" data-pane-thread-id={threadB}>
        <div data-transcript-window="">
          <div data-transcript-row="">Ready reply</div>
        </div>
        <textarea aria-label="Message" className="composer-input" />
      </section>,
    );

    // Deadline already expired before first frame check.
    traceThreadSwitchReady(threadB, { timeoutMs: 50 });
    now = 1_050;
    flush();
    flush();
    expect(readInteractionMarks()).toEqual([]);

    // Ready on frame 1, but deadline expires before painted confirmation frame 2.
    now = 2_000;
    traceThreadSwitchReady(threadB, { timeoutMs: 50 });
    now = 2_020;
    flush();
    expect(readInteractionMarks()).toEqual([]);
    now = 2_050;
    flush();
    expect(readInteractionMarks()).toEqual([]);
  });

  it("rejects hidden documents and waits until visible and painted", () => {
    (globalThis as { __OCTANT_PERF_TRACE?: boolean }).__OCTANT_PERF_TRACE = true;
    const flush = stubFrames();
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");

    render(
      <section className="workspace-pane" data-active="true" data-pane-thread-id={threadB}>
        <div data-transcript-window="">
          <div data-transcript-row="">Ready reply</div>
        </div>
        <textarea aria-label="Message" className="composer-input" />
      </section>,
    );

    traceThreadSwitchReady(threadB);
    flush();
    flush();
    expect(readInteractionMarks()).toEqual([]);

    visibility.mockReturnValue("visible");
    flush();
    expect(readInteractionMarks()).toEqual([]);
    flush();
    expect(readInteractionMarks().map((mark) => mark.name)).toEqual(["thread-switch-ready"]);
  });

  it("rejects CSS-hidden controls (display:none, visibility:hidden/collapse, opacity:0)", () => {
    (globalThis as { __OCTANT_PERF_TRACE?: boolean }).__OCTANT_PERF_TRACE = true;
    const flush = stubFrames();

    const { rerender } = render(
      <section
        className="workspace-pane"
        data-active="true"
        data-pane-thread-id={threadB}
        style={{ display: "none" }}
      >
        <div data-transcript-window="">
          <div data-transcript-row="">Hidden pane</div>
        </div>
        <textarea aria-label="Message" className="composer-input" />
      </section>,
    );

    traceThreadSwitchReady(threadB);
    flush();
    flush();
    expect(readInteractionMarks()).toEqual([]);

    rerender(
      <section className="workspace-pane" data-active="true" data-pane-thread-id={threadB}>
        <div data-transcript-window="" style={{ visibility: "hidden" }}>
          <div data-transcript-row="">Visibility hidden transcript</div>
        </div>
        <textarea aria-label="Message" className="composer-input" />
      </section>,
    );
    flush();
    flush();
    expect(readInteractionMarks()).toEqual([]);

    rerender(
      <section className="workspace-pane" data-active="true" data-pane-thread-id={threadB}>
        <div data-transcript-window="">
          <div data-transcript-row="">Visible transcript</div>
        </div>
        <textarea
          aria-label="Message"
          className="composer-input"
          style={{ visibility: "collapse" }}
        />
      </section>,
    );
    flush();
    flush();
    expect(readInteractionMarks()).toEqual([]);

    rerender(
      <section className="workspace-pane" data-active="true" data-pane-thread-id={threadB}>
        <div data-transcript-window="">
          <div data-transcript-row="">Visible transcript</div>
        </div>
        <textarea aria-label="Message" className="composer-input" style={{ opacity: "0" }} />
      </section>,
    );
    flush();
    flush();
    expect(readInteractionMarks()).toEqual([]);

    rerender(
      <section className="workspace-pane" data-active="true" data-pane-thread-id={threadB}>
        <div data-transcript-window="">
          <div data-transcript-row="">Visible transcript</div>
        </div>
        <textarea aria-label="Message" className="composer-input" />
      </section>,
    );
    flush();
    expect(readInteractionMarks()).toEqual([]);
    flush();
    expect(readInteractionMarks().map((mark) => mark.name)).toEqual(["thread-switch-ready"]);
  });

  it("rejects zero-size controls and overlay-covered composers when real layout and hit-testing are present", () => {
    (globalThis as { __OCTANT_PERF_TRACE?: boolean }).__OCTANT_PERF_TRACE = true;
    const flush = stubFrames();

    const { container } = render(
      <div>
        <section className="workspace-pane" data-active="true" data-pane-thread-id={threadB}>
          <div data-transcript-window="">
            <div data-transcript-row="">Visible transcript</div>
          </div>
          <textarea aria-label="Message" className="composer-input" />
        </section>
        <div className="modal-overlay" />
      </div>,
    );

    const pane = container.querySelector<HTMLElement>(".workspace-pane");
    const transcript = container.querySelector<HTMLElement>("[data-transcript-row]");
    const composer = container.querySelector<HTMLElement>(".composer-input");
    const overlay = container.querySelector<HTMLElement>(".modal-overlay");
    if (!pane || !transcript || !composer || !overlay) throw new Error("Missing elements");

    const rect = (width: number, height: number): DOMRect =>
      ({
        x: 10,
        y: 10,
        left: 10,
        top: 10,
        right: 10 + width,
        bottom: 10 + height,
        width,
        height,
        toJSON: () => ({}),
      }) as DOMRect;

    vi.spyOn(pane, "getBoundingClientRect").mockReturnValue(rect(800, 600));
    vi.spyOn(transcript, "getBoundingClientRect").mockReturnValue(rect(600, 40));
    const composerRect = vi.spyOn(composer, "getBoundingClientRect").mockReturnValue(rect(0, 0));

    let hitTarget: Element | null = overlay;
    const originalElementFromPoint = Object.getOwnPropertyDescriptor(document, "elementFromPoint");
    Object.defineProperty(document, "elementFromPoint", {
      configurable: true,
      value: vi.fn(() => hitTarget),
    });

    try {
      traceThreadSwitchReady(threadB);

      // Zero-size composer is rejected even though pane and transcript have size.
      flush();
      flush();
      expect(readInteractionMarks()).toEqual([]);

      // Positive composer size, but still covered by an overlay.
      composerRect.mockReturnValue(rect(500, 48));
      flush();
      flush();
      expect(readInteractionMarks()).toEqual([]);

      // Overlay clears: frame 1 observes readiness, frame 2 confirms paint and emits mark.
      hitTarget = composer;
      flush();
      expect(readInteractionMarks()).toEqual([]);
      flush();
      expect(readInteractionMarks()).toEqual([
        expect.objectContaining({
          layer: "renderer",
          name: "thread-switch-ready",
          threadId: threadB,
        }),
      ]);
    } finally {
      if (originalElementFromPoint !== undefined) {
        Object.defineProperty(document, "elementFromPoint", originalElementFromPoint);
      } else {
        delete (document as { elementFromPoint?: unknown }).elementFromPoint;
      }
    }
  });

  it("never emits thread-switch-ready when requestAnimationFrame is unavailable", async () => {
    (globalThis as { __OCTANT_PERF_TRACE?: boolean }).__OCTANT_PERF_TRACE = true;
    const flushPrior = stubFrames();

    render(
      <section className="workspace-pane" data-active="true" data-pane-thread-id={threadB}>
        <div data-transcript-window="">
          <div data-transcript-row="">Ready reply</div>
        </div>
        <textarea aria-label="Message" className="composer-input" />
      </section>,
    );

    // Start a watch while rAF is present, then remove rAF before switching to threadB.
    traceThreadSwitchReady(threadA);
    vi.stubGlobal("requestAnimationFrame", undefined);

    const stop = traceThreadSwitchReady(threadB);
    // Flushing the superseded prior watch must not emit, and no timer fallback may fire.
    flushPrior();
    flushPrior();
    await new Promise<void>((resolve) => setTimeout(resolve, 30));
    expect(readInteractionMarks()).toEqual([]);
    expect(() => stop()).not.toThrow();
  });
});
