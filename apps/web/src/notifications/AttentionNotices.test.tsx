import { act, cleanup, render, renderHook, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AttentionNotices } from "./AttentionNotices";
import { writeInAppNotices } from "./desktopNotificationMode";
import type { ThreadStopSignal } from "./threadAttention";
import { useThreadAttentionNotifications } from "./useThreadAttentionNotifications";

const failed: ThreadStopSignal = {
  threadId: "thread-a",
  reason: "turn-failed",
  title: "Port the parser",
  source: "code",
  projectId: "project-1",
};

describe("in-app notices", () => {
  it("keeps an unfinished quote in the title from hiding a match in the detail", () => {
    const item = { ...failed, title: 'token="pending', detail: 'password="private-value"' };
    render(
      <AttentionNotices
        notices={[{ id: "one", item }]}
        displayMask={{ enabled: true }}
        onOpenThread={vi.fn()}
        onDismiss={vi.fn()}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("•••• — ••••");
    expect(screen.getByRole("alert")).not.toHaveTextContent("private-value");
  });

  it("masks a visible notice without changing the thread that opens", async () => {
    const item = {
      ...failed,
      title: "Ask Ada   Smith",
      detail: "See /Users/henrik/plan on 192.0.2.9",
    };
    const props = {
      notices: [{ id: "one", item }],
      onOpenThread: vi.fn(),
      onDismiss: vi.fn(),
    };
    const view = render(<AttentionNotices {...props} />);
    expect(screen.getByRole("alert")).toHaveTextContent(item.detail);
    view.rerender(
      <AttentionNotices
        {...props}
        displayMask={{ enabled: true, identities: ["Ada", "Ada Smith"] }}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Ask •••• — See /Users/••••/plan on ••••");
    expect(view.container.innerHTML).not.toMatch(/Ada|henrik|192\.0\.2\.9/);
    await userEvent.click(screen.getByRole("button", { name: "Open thread" }));
    expect(props.onOpenThread).toHaveBeenCalledExactlyOnceWith(item);
    view.rerender(<AttentionNotices {...props} displayMask={{ enabled: false }} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Ask Ada");
  });

  beforeEach(() => {
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
  });
  afterEach(() => {
    cleanup();
    writeInAppNotices(false);
    vi.restoreAllMocks();
  });

  it("opens the thread from a notice's Open thread, and closes a thread's notices when it opens", async () => {
    const user = userEvent.setup();
    const onOpenThread = vi.fn();
    const onDismiss = vi.fn();
    render(
      <AttentionNotices
        notices={[{ id: "notice-1", item: failed }]}
        onDismiss={onDismiss}
        onOpenThread={onOpenThread}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Turn failed");
    expect(screen.getByRole("alert")).toHaveTextContent("Port the parser");
    await user.click(screen.getByRole("button", { name: /Open thread/ }));
    expect(onDismiss).toHaveBeenCalledWith("notice-1");
    expect(onOpenThread).toHaveBeenCalledWith(failed);

    // Nothing shows while the switch is off; with it on, a stop that arrives
    // after the window loaded becomes a notice, and opening its thread any way
    // at all closes it.
    type Props = {
      readonly stops: ReadonlyArray<ThreadStopSignal>;
      readonly watchedThreadKey?: string;
    };
    const arriving = () =>
      renderHook(
        (props: Props) =>
          useThreadAttentionNotifications({
            signals: [],
            waitingThreads: { inbox: 0, unfocused: 0 },
            ...props,
          }),
        {
          initialProps: { stops: [] } as Props,
        },
      );
    const quiet = arriving();
    quiet.rerender({ stops: [failed] });
    expect(quiet.result.current.notices).toEqual([]);
    quiet.unmount();

    act(() => writeInAppNotices(true));
    const { result, rerender } = arriving();
    rerender({ stops: [failed] });
    expect(result.current.notices.map((notice) => notice.item)).toEqual([failed]);
    rerender({ stops: [failed], watchedThreadKey: "code:thread-a" });
    expect(result.current.notices).toEqual([]);

    // A notice leaves once its event is no longer outstanding.
    const cleared = arriving();
    cleared.rerender({ stops: [failed] });
    expect(cleared.result.current.notices).toHaveLength(1);
    cleared.rerender({ stops: [] });
    expect(cleared.result.current.notices).toEqual([]);
  });
});
