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

describe("thread switch readiness tracing", () => {
  afterEach(() => {
    delete (globalThis as { __OCTANT_PERF_TRACE?: boolean }).__OCTANT_PERF_TRACE;
    clearInteractionMarks();
    vi.restoreAllMocks();
  });

  it("distinguishes selection from visible thread transcript and usable composer across delayed double switches", async () => {
    (globalThis as { __OCTANT_PERF_TRACE?: boolean }).__OCTANT_PERF_TRACE = true;
    const frames: Array<FrameRequestCallback> = [];
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    });
    vi.stubGlobal("cancelAnimationFrame", () => {});

    const flush = () => {
      const pending = frames.splice(0);
      for (const callback of pending) callback(performance.now());
    };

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
    expect(readInteractionMarks().some((mark) => mark.name === "thread-switch-ready")).toBe(false);

    // Thread B becomes active and visible with transcript + usable composer: NOW switch completes.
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
    expect(readInteractionMarks()).toEqual([]);
  });
});
