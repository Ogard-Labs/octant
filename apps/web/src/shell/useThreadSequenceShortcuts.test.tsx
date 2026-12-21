import { render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isApplePlatform } from "../platform";
import type { SidebarThreadTarget } from "./navigationModel";
import { useThreadSequenceShortcuts } from "./useThreadSequenceShortcuts";

function Shortcuts(props: {
  readonly current?: SidebarThreadTarget;
  readonly open: (thread: SidebarThreadTarget) => void;
}) {
  useThreadSequenceShortcuts({ currentThread: props.current, open: props.open });
  return null;
}

function Sidebar(props: { readonly ids: ReadonlyArray<string> }) {
  return (
    <div data-octant-sidebar-content>
      {props.ids.map((id) => (
        <button data-thread-id={id} data-thread-mode="work" key={id} type="button" />
      ))}
      <details className="project-shelf">
        <summary>Settled</summary>
        <button data-thread-id="settled-one" data-thread-mode="work" type="button" />
      </details>
    </div>
  );
}

function installDesktopHost() {
  Object.defineProperty(window, "octantHost", {
    configurable: true,
    value: {
      setProviderCredential: () => undefined,
      providerCredentialStatus: () => undefined,
      clearProviderCredential: () => undefined,
      listProviderApiKeys: () => undefined,
      addProviderApiKey: () => undefined,
    },
  });
}

function press(
  key: string,
  modifiers: { readonly alt?: boolean; readonly target?: Element } = {},
): KeyboardEvent {
  const apple = isApplePlatform();
  const event = new KeyboardEvent("keydown", {
    key,
    altKey: modifiers.alt === true,
    metaKey: apple,
    ctrlKey: !apple,
    bubbles: true,
    cancelable: true,
  });
  (modifiers.target ?? window).dispatchEvent(event);
  return event;
}

beforeEach(() => {
  // Next and previous ship unset on Windows and Linux, so the keys are read
  // as the Mac's.
  vi.spyOn(window.navigator, "platform", "get").mockReturnValue("MacIntel");
});

afterEach(() => {
  vi.restoreAllMocks();
  Reflect.deleteProperty(window, "octantHost");
});

describe("moving between threads from the keyboard", () => {
  it("opens the next drawn row on Mod+Alt+ArrowDown and skips a closed shelf", () => {
    const open = vi.fn();
    render(
      <>
        <Sidebar ids={["a", "b", "c"]} />
        <Shortcuts current={{ mode: "work", threadId: "b" }} open={open} />
      </>,
    );

    const event = press("ArrowDown", { alt: true });

    expect(open).toHaveBeenCalledExactlyOnceWith({ mode: "work", threadId: "c" });
    expect(event.defaultPrevented).toBe(true);
  });

  it("steps and jumps by kind, skipping only duplicates of the same row", () => {
    installDesktopHost();
    const open = vi.fn();
    const work = { mode: "work" as const, threadId: "shared" };
    const code = { mode: "code" as const, threadId: "shared" };
    render(
      <>
        <div data-octant-sidebar-content>
          <button data-thread-id="shared" data-thread-mode="work" type="button" />
          <button data-thread-id="shared" data-thread-mode="work" type="button" />
          <button data-thread-id="shared" data-thread-mode="code" type="button" />
          <button data-thread-id="last" data-thread-mode="chat" type="button" />
        </div>
        <Shortcuts current={code} open={open} />
      </>,
    );
    press("ArrowUp", { alt: true });
    press("ArrowDown", { alt: true });
    press("2");
    expect(open.mock.calls).toEqual([[work], [{ mode: "chat", threadId: "last" }], [code]]);
  });

  it("opens the third visible row on Mod+3 in the desktop app and nothing with fewer rows", () => {
    installDesktopHost();
    const open = vi.fn();
    const { rerender } = render(
      <>
        <Sidebar ids={["a", "b", "c"]} />
        <Shortcuts open={open} />
      </>,
    );
    press("3");
    expect(open).toHaveBeenCalledExactlyOnceWith({ mode: "work", threadId: "c" });

    open.mockClear();
    rerender(
      <>
        <Sidebar ids={["a", "b"]} />
        <Shortcuts open={open} />
      </>,
    );
    const event = press("3");
    expect(open).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });

  it("leaves the numbered jump unset in a browser, which keeps Mod+digit for its tabs", () => {
    const open = vi.fn();
    render(
      <>
        <Sidebar ids={["a", "b", "c"]} />
        <Shortcuts open={open} />
      </>,
    );

    press("3");

    expect(open).not.toHaveBeenCalled();
  });

  it("does not answer inside a dialog or when another surface already took the press", () => {
    installDesktopHost();
    const open = vi.fn();
    const view = render(
      <>
        <Sidebar ids={["a", "b", "c"]} />
        <div role="dialog">
          <input aria-label="inside" />
        </div>
        <Shortcuts open={open} />
      </>,
    );
    const inside = view.getByLabelText("inside");

    press("1", { target: inside });
    const taken = new KeyboardEvent("keydown", {
      key: "1",
      metaKey: isApplePlatform(),
      ctrlKey: !isApplePlatform(),
      cancelable: true,
    });
    taken.preventDefault();
    window.dispatchEvent(taken);

    expect(open).not.toHaveBeenCalled();
  });
});
