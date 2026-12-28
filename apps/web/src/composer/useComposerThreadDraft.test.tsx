import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { createComposerThreadDraftStore } from "./composerThreadDraftStore";
import { useComposerThreadDraft } from "./useComposerThreadDraft";

function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (key) => data.get(key) ?? null,
    key: (index) => [...data.keys()][index] ?? null,
    removeItem: (key) => {
      data.delete(key);
    },
    setItem: (key, value) => {
      data.set(key, value);
    },
  };
}

const folderlessThread = "00000000-0000-4000-8000-000000000811";
const otherChat = "00000000-0000-4000-8000-000000000812";
const folderThread = "00000000-0000-4000-8000-000000000821";
const checkoutThread = "00000000-0000-4000-8000-000000000831";

describe("useComposerThreadDraft", () => {
  it("restores Chat text and caret after leaving the thread", () => {
    const store = createComposerThreadDraftStore(memoryStorage());
    const { result, rerender } = renderHook(
      ({ threadId }) => useComposerThreadDraft({ mode: "chat", store, threadId }),
      { initialProps: { threadId: folderlessThread } },
    );

    act(() => result.current.setDraft("leave this here", 5));
    rerender({ threadId: otherChat });
    expect(result.current.text).toBe("");
    rerender({ threadId: folderlessThread });
    expect(result.current.text).toBe("leave this here");
    expect(result.current.caretIndex).toBe(5);
  });

  it("restores a folderless draft after the controller remounts, as a restart would", () => {
    const store = createComposerThreadDraftStore(memoryStorage());
    const first = renderHook(() =>
      useComposerThreadDraft({ mode: "chat", store, threadId: folderlessThread }),
    );
    act(() => first.result.current.setDraft("survives restart", 3));
    first.unmount();

    const second = renderHook(() =>
      useComposerThreadDraft({ mode: "chat", store, threadId: folderlessThread }),
    );
    expect(second.result.current.text).toBe("survives restart");
    expect(second.result.current.caretIndex).toBe(3);
    second.unmount();
  });

  it("clears a folderless draft so sending cannot bring it back", () => {
    const store = createComposerThreadDraftStore(memoryStorage());
    const { result } = renderHook(() =>
      useComposerThreadDraft({ mode: "chat", store, threadId: folderlessThread }),
    );
    act(() => result.current.setDraft("send this"));
    act(() => result.current.clear());
    expect(result.current.text).toBe("");
    expect(store.read("chat", folderlessThread)).toBeUndefined();
  });

  it("purges a folderless draft with its thread", () => {
    const store = createComposerThreadDraftStore(memoryStorage());
    const { result } = renderHook(() =>
      useComposerThreadDraft({ mode: "chat", store, threadId: folderlessThread }),
    );
    act(() => result.current.setDraft("do not keep"));
    act(() => result.current.purge(folderlessThread));
    expect(result.current.text).toBe("");
    expect(store.read("chat", folderlessThread)).toBeUndefined();
  });

  it("restores a folder draft after leaving the thread and remounting", () => {
    const store = createComposerThreadDraftStore(memoryStorage());
    const { result, rerender, unmount } = renderHook(
      ({ threadId }) => useComposerThreadDraft({ mode: "work", store, threadId }),
      { initialProps: { threadId: folderThread } },
    );
    act(() => result.current.setDraft("quarterly notes", 9));
    rerender({ threadId: "00000000-0000-4000-8000-000000000822" });
    expect(result.current.text).toBe("");
    rerender({ threadId: folderThread });
    expect(result.current.text).toBe("quarterly notes");
    expect(result.current.caretIndex).toBe(9);
    unmount();

    const remounted = renderHook(() =>
      useComposerThreadDraft({ mode: "work", store, threadId: folderThread }),
    );
    expect(remounted.result.current.text).toBe("quarterly notes");
    remounted.unmount();
  });

  it("clears and purges a folder draft", () => {
    const store = createComposerThreadDraftStore(memoryStorage());
    const { result } = renderHook(() =>
      useComposerThreadDraft({ mode: "work", store, threadId: folderThread }),
    );
    act(() => result.current.setDraft("artifact body"));
    act(() => result.current.clear());
    expect(result.current.text).toBe("");
    act(() => result.current.setDraft("artifact body"));
    act(() => result.current.purge(folderThread));
    expect(store.read("work", folderThread)).toBeUndefined();
  });

  it("restores a checkout draft after leaving the thread and remounting", () => {
    const store = createComposerThreadDraftStore(memoryStorage());
    const { result, rerender, unmount } = renderHook(
      ({ threadId }) => useComposerThreadDraft({ mode: "code", store, threadId }),
      { initialProps: { threadId: checkoutThread } },
    );
    act(() => result.current.setDraft("fix the flaky test", 8));
    rerender({ threadId: "00000000-0000-4000-8000-000000000832" });
    expect(result.current.text).toBe("");
    rerender({ threadId: checkoutThread });
    expect(result.current.text).toBe("fix the flaky test");
    expect(result.current.caretIndex).toBe(8);
    unmount();

    const remounted = renderHook(() =>
      useComposerThreadDraft({ mode: "code", store, threadId: checkoutThread }),
    );
    expect(remounted.result.current.text).toBe("fix the flaky test");
    remounted.unmount();
  });

  it("clears and purges a checkout draft", () => {
    const store = createComposerThreadDraftStore(memoryStorage());
    const { result } = renderHook(() =>
      useComposerThreadDraft({ mode: "code", store, threadId: checkoutThread }),
    );
    act(() => result.current.setDraft("follow-up"));
    act(() => result.current.clear());
    expect(result.current.text).toBe("");
    act(() => result.current.setDraft("follow-up"));
    act(() => result.current.purge(checkoutThread));
    expect(store.read("code", checkoutThread)).toBeUndefined();
  });

  it("marks the abandoned thread when told its id after the current thread has changed", () => {
    const store = createComposerThreadDraftStore(memoryStorage());
    const { result, rerender } = renderHook(
      ({ threadId }) => useComposerThreadDraft({ mode: "chat", store, threadId }),
      { initialProps: { threadId: folderlessThread } },
    );
    act(() => result.current.setDraft("keep this text"));
    rerender({ threadId: otherChat });
    act(() => result.current.markStagedDropped(folderlessThread));
    expect(store.read("chat", folderlessThread)?.stagedDropped).toBe(true);
    expect(store.read("chat", otherChat)).toBeUndefined();
  });

  it("keeps a failed send's text on the thread that sent it", () => {
    const store = createComposerThreadDraftStore(memoryStorage());
    const { result, rerender } = renderHook(
      ({ threadId }) => useComposerThreadDraft({ mode: "chat", store, threadId }),
      { initialProps: { threadId: folderlessThread } },
    );
    act(() => result.current.clearFor(folderlessThread));
    rerender({ threadId: otherChat });
    act(() => result.current.setDraft("newer draft"));
    act(() => result.current.writeFor(folderlessThread, "original prompt", 3));
    expect(result.current.text).toBe("newer draft");
    rerender({ threadId: folderlessThread });
    expect(result.current.text).toBe("original prompt");
    expect(result.current.caretIndex).toBe(3);
  });
});

describe("useComposerThreadDraft subscriptions", () => {
  it("leaves the checkout composer alone while the user types in Chat", () => {
    const store = createComposerThreadDraftStore(memoryStorage());
    const chat = renderHook(() =>
      useComposerThreadDraft({ mode: "chat", store, threadId: folderlessThread }),
    );
    let codeRenders = 0;
    const code = renderHook(() => {
      codeRenders += 1;
      return useComposerThreadDraft({ mode: "code", store, threadId: checkoutThread });
    });
    const rendersBeforeTyping = codeRenders;

    act(() => chat.result.current.setDraft("h", 1));
    act(() => chat.result.current.setDraft("he", 2));
    act(() => chat.result.current.setDraft("hey", 3));

    expect(chat.result.current.text).toBe("hey");
    expect(codeRenders).toBe(rendersBeforeTyping);

    act(() => code.result.current.setDraft("now me", 6));
    expect(code.result.current.text).toBe("now me");
    expect(codeRenders).toBeGreaterThan(rendersBeforeTyping);
  });
});
