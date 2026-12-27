import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useNavigatorActivity } from "./useNavigatorActivity";

describe("Navigator's activity on its face", () => {
  it("keeps following a quick reply after dismissal and defers to the full view once it opens", () => {
    const { result, rerender } = renderHook((open) => useNavigatorActivity(open), {
      initialProps: true,
    });
    act(() => result.current.noteQuickChat({ replying: true, failed: false }));
    rerender(false);
    act(() => result.current.noteQuickChat({ replying: false, failed: false }));
    expect(result.current.unread).toBe(true);
    rerender(true);
    act(() => result.current.note({ replying: true, failed: false }));
    act(() => result.current.noteQuickChat(undefined));
    expect(result.current.replying).toBe(true);
    expect(result.current.unread).toBe(false);
  });

  it("marks a reply that ends while Navigator is closed as new, until Navigator opens", () => {
    const { result, rerender } = renderHook(({ open }) => useNavigatorActivity(open), {
      initialProps: { open: true },
    });
    act(() => result.current.note({ replying: true, failed: false }));
    rerender({ open: false });
    expect(result.current.replying).toBe(true);

    act(() => result.current.note({ replying: false, failed: false }));
    expect(result.current.unread).toBe(true);
    expect(result.current.replying).toBe(false);

    rerender({ open: true });
    expect(result.current.unread).toBe(false);
  });

  it("does not call a reply new when it ended with Navigator open", () => {
    const { result } = renderHook(() => useNavigatorActivity(true));
    act(() => result.current.note({ replying: true, failed: false }));
    act(() => result.current.note({ replying: false, failed: true }));
    expect(result.current.unread).toBe(false);
    expect(result.current.failed).toBe(true);
  });

  it("says nothing arrived when the conversation stops being followed mid-reply", () => {
    const { result, rerender } = renderHook(({ open }) => useNavigatorActivity(open), {
      initialProps: { open: true },
    });
    act(() => result.current.note({ replying: true, failed: false }));
    rerender({ open: false });
    act(() => result.current.note(undefined));
    expect(result.current.unread).toBe(false);
    expect(result.current.replying).toBe(false);
  });

  it("does not call a reply new when it ended on screen in the side panel's tab, and keeps replying when that tab closes mid-reply", () => {
    const { result } = renderHook(() => useNavigatorActivity(false));
    act(() => result.current.note({ replying: true, failed: false }));
    // The tab opens on the same conversation, then closes while it replies.
    act(() => result.current.noteSecondView({ replying: true, failed: false }));
    act(() => result.current.noteSecondView(undefined));
    expect(result.current.replying).toBe(true);

    // Reopened, it shows the reply ending.
    act(() => result.current.noteSecondView({ replying: true, failed: false }));
    act(() => result.current.note({ replying: false, failed: false }));
    expect(result.current.unread).toBe(false);
  });
});
