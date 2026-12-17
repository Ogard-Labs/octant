import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  browserFallbackNotice,
  ThreadNoticeProvider,
  useThreadNoticeStore,
  useThreadNotices,
} from "./threadNotices";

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
        </p>
      ))}
    </section>
  );
}

afterEach(() => vi.useRealTimers());

describe("thread notices", () => {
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
});
