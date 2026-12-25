import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  browserFallbackNotice,
  ThreadNoticeProvider,
  useSayInThread,
  useThreadNoticeStore,
  useThreadNotices,
} from "./threadNotices";
import { ThreadPane } from "./threadNotices.test-support";

function Harness(props: {
  readonly say: { current: ReturnType<typeof useThreadNoticeStore>["say"] | undefined };
}) {
  const store = useThreadNoticeStore();
  props.say.current = store.say;
  return (
    <ThreadNoticeProvider value={store.slot}>
      <Thread id="a" />
      <Thread id="b" />
    </ThreadNoticeProvider>
  );
}

function Thread(props: { readonly id: string }) {
  const notices = useThreadNotices(props.id);
  return (
    <section aria-label={`Thread ${props.id}`}>
      {notices.map((notice) => (
        <p data-transient={notice.transient === true} key={notice.key}>
          {notice.text}
          {notice.action}
          {notice.onDismiss === undefined ? null : (
            <button onClick={notice.onDismiss} type="button">
              Dismiss
            </button>
          )}
        </p>
      ))}
    </section>
  );
}

afterEach(() => vi.useRealTimers());

describe("thread notices", () => {
  it("lets a part of the thread's pane say something that outlives the part", async () => {
    const user = userEvent.setup();
    function Request() {
      const say = useSayInThread();
      const [open, setOpen] = useState(true);
      if (!open) return null;
      return (
        <button
          onClick={() => {
            say?.("a", { tone: "neutral", text: "The request had already ended." });
            setOpen(false);
          }}
          type="button"
        >
          Answer
        </button>
      );
    }
    render(
      <ThreadPane threadId="a">
        <Request />
      </ThreadPane>,
    );
    await user.click(screen.getByRole("button", { name: "Answer" }));
    expect(screen.queryByRole("button", { name: "Answer" })).toBeNull();
    expect(screen.getByText("The request had already ended.")).toBeVisible();
  });

  it("keeps the browser fallback and its recovery action beside the affected composer", async () => {
    const user = userEvent.setup();
    const say: { current: ReturnType<typeof useThreadNoticeStore>["say"] | undefined } = {
      current: undefined,
    };
    const open = vi.fn();
    render(<Harness say={say} />);
    act(() => say.current?.("a", browserFallbackNotice(open)));
    expect(screen.getByRole("region", { name: "Thread a" })).toHaveTextContent(
      "Octant sent the link to your browser because it couldn’t open it here.",
    );
    expect(screen.getByRole("region", { name: "Thread b" })).toBeEmptyDOMElement();
    await user.click(screen.getByRole("button", { name: "Open in browser" }));
    expect(open).toHaveBeenCalledOnce();
    await user.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("button", { name: "Open in browser" })).toBeNull();
  });

  it("draws a notice only in the thread it is about, and keeps it until it is dismissed", async () => {
    const user = userEvent.setup();
    const say: { current: ReturnType<typeof useThreadNoticeStore>["say"] | undefined } = {
      current: undefined,
    };
    render(<Harness say={say} />);
    act(() => say.current?.("a", { tone: "warning", text: "The link opened elsewhere." }));

    expect(screen.getByRole("region", { name: "Thread a" })).toHaveTextContent(
      "The link opened elsewhere.",
    );
    expect(screen.getByRole("region", { name: "Thread b" })).toBeEmptyDOMElement();
    await user.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.getByRole("region", { name: "Thread a" })).toBeEmptyDOMElement();
  });

  it("does not restart a passing notice's clock when something is said in another thread", () => {
    vi.useFakeTimers();
    const say: { current: ReturnType<typeof useThreadNoticeStore>["say"] | undefined } = {
      current: undefined,
    };
    render(<Harness say={say} />);
    act(() => say.current?.("b", { tone: "neutral", passing: true, text: "Reply detail: Brief." }));
    act(() => vi.advanceTimersByTime(3_000));
    act(() => say.current?.("a", { tone: "warning", text: "Elsewhere." }));
    act(() => vi.advanceTimersByTime(1_100));

    expect(screen.getByRole("region", { name: "Thread b" })).toBeEmptyDOMElement();
  });

  it("lets a passing notice leave by itself as the composer's quiet line", () => {
    vi.useFakeTimers();
    const say: { current: ReturnType<typeof useThreadNoticeStore>["say"] | undefined } = {
      current: undefined,
    };
    render(<Harness say={say} />);
    act(() => say.current?.("b", { tone: "neutral", passing: true, text: "Reply detail: Brief." }));

    expect(screen.getByText("Reply detail: Brief.")).toHaveAttribute("data-transient", "true");
    expect(screen.queryByRole("button", { name: "Dismiss" })).toBeNull();
    act(() => vi.advanceTimersByTime(4_100));
    expect(screen.getByRole("region", { name: "Thread b" })).toBeEmptyDOMElement();
  });

  it("keeps a failure nobody has read when a passing line or another message follows it", () => {
    vi.useFakeTimers();
    const say: { current: ReturnType<typeof useThreadNoticeStore>["say"] | undefined } = {
      current: undefined,
    };
    render(<Harness say={say} />);
    const thread = () => screen.getByRole("region", { name: "Thread a" });
    act(() => say.current?.("a", { tone: "danger", text: "Couldn't send the first message." }));
    act(() => say.current?.("a", { tone: "neutral", passing: true, text: "Reply detail: Low." }));
    act(() => say.current?.("a", { tone: "neutral", passing: true, text: "Reply detail: High." }));
    act(() => say.current?.("a", { tone: "warning", text: "The Terminal kept running." }));

    // The newest first, and one passing line at a time.
    expect([...thread().querySelectorAll("p")].map((line) => line.firstChild?.textContent)).toEqual(
      ["The Terminal kept running.", "Reply detail: High.", "Couldn't send the first message."],
    );
    act(() => vi.advanceTimersByTime(4_100));
    expect(screen.queryByText("Reply detail: High.")).toBeNull();
    expect(thread()).toHaveTextContent("Couldn't send the first message.");

    // Each is put away on its own.
    fireEvent.click(screen.getAllByRole("button", { name: "Dismiss" })[0] as HTMLElement);
    expect(screen.queryByText("The Terminal kept running.")).toBeNull();
    expect(thread()).toHaveTextContent("Couldn't send the first message.");
  });

  it("counts a message said again word for word once", () => {
    const say: { current: ReturnType<typeof useThreadNoticeStore>["say"] | undefined } = {
      current: undefined,
    };
    render(<Harness say={say} />);
    act(() => say.current?.("a", { tone: "warning", text: "The request had already ended." }));
    act(() => say.current?.("a", { tone: "warning", text: "The request had already ended." }));
    expect(screen.getAllByText("The request had already ended.")).toHaveLength(1);
  });
});
