import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type ComposerRest, ComposerRestContext } from "./composerRest";
import { FrozenBarScope } from "./frozenBarScope";
import { ThreadComposer, type ThreadComposerProps } from "./ThreadComposer";

const WHOLE = 104;
const LINE = 40;
const elsewhere: ComposerRest = {
  provider: { displayName: "Claude", driverKind: "claude" },
};

const animate = vi.fn();

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (
    this: HTMLElement,
  ) {
    return this.closest('[data-resting="true"]') === null ? WHOLE : LINE;
  });
  Object.defineProperty(HTMLElement.prototype, "animate", { configurable: true, value: animate });
});

afterEach(() => {
  animate.mockReset();
  Reflect.deleteProperty(HTMLElement.prototype, "animate");
  delete document.documentElement.dataset["octantReducedMotion"];
  vi.restoreAllMocks();
});

/** A thread's pane: what was said, a card that stands on the box, and the box. */
function Pane(props: {
  readonly rest?: ComposerRest | undefined;
  readonly composer?: Partial<ThreadComposerProps>;
  /** The pane without its box. */
  readonly bare?: boolean;
}) {
  return (
    <ComposerRestContext.Provider value={props.rest}>
      <section aria-label="Thread">
        <div className="transcript-scroll" data-testid="words" />
        <div data-testid="card" />
        {props.bare === true ? null : (
          <ThreadComposer
            ariaLabel="Message box"
            input={<textarea aria-label="Message" className="composer-input" />}
            presentation="follow-up"
            row={{
              attach: <button type="button">Attach</button>,
              actions: { kind: "send", send: { ariaLabel: "Send", onSend: vi.fn() } },
            }}
            {...props.composer}
          />
        )}
      </section>
      <button type="button">Another thread</button>
    </ComposerRestContext.Provider>
  );
}

const box = () => screen.getByRole("region", { name: "Message box" });
const prompt = () => screen.getByRole("textbox", { name: "Message" });
const room = () =>
  screen.getByRole("region", { name: "Thread" }).style.getPropertyValue("--oct-composer-rest-room");
const isOneLine = () => box().dataset["resting"] === "true";

describe("the message box of a thread the person is not in", () => {
  it("is one line that ends in the mark of whose thread it is, and whole in the thread in use", () => {
    const { rerender } = render(<Pane rest={elsewhere} />);
    expect(isOneLine()).toBe(true);
    expect(box().querySelector('.composer-rest [data-driver-kind="claude"]')).not.toBeNull();

    rerender(<Pane />);
    expect(isOneLine()).toBe(false);
    expect(box().querySelector(".composer-rest")).toBeNull();
  });

  it("names no provider while provider marks are off", () => {
    render(<Pane rest={{}} />);
    expect(isOneLine()).toBe(true);
    expect(box().querySelector("[data-driver-kind]")).toBeNull();
  });

  it("opens when the prompt gets the focus, and is one line again when the focus leaves", () => {
    render(<Pane rest={elsewhere} />);
    act(() => prompt().focus());
    expect(isOneLine()).toBe(false);
    // From the prompt to another control of the same box: still in it.
    act(() => screen.getByRole("button", { name: "Send" }).focus());
    expect(isOneLine()).toBe(false);
    act(() => screen.getByRole("button", { name: "Another thread" }).focus());
    expect(isOneLine()).toBe(true);
  });

  it("opens when it is pressed anywhere, with the cursor in the prompt", async () => {
    const user = userEvent.setup();
    render(<Pane rest={elsewhere} />);
    const surface = box().querySelector(".thread-composer__surface") as HTMLElement;
    await user.pointer({ keys: "[MouseLeft>]", target: surface });
    // Nothing moves under the pointer while it is down.
    expect(prompt()).toHaveFocus();
    expect(isOneLine()).toBe(true);
    await user.pointer({ keys: "[/MouseLeft]", target: surface });
    await waitFor(() => expect(isOneLine()).toBe(false));
  });

  it("leaves the other mouse buttons alone", () => {
    render(<Pane rest={elsewhere} />);
    fireEvent.mouseDown(box().querySelector(".thread-composer__surface") as HTMLElement, {
      button: 2,
    });
    expect(prompt()).not.toHaveFocus();
  });

  it("stays whole when another thread is chosen while the cursor is in it", () => {
    const { rerender } = render(<Pane />);
    act(() => prompt().focus());
    rerender(<Pane rest={elsewhere} />);
    expect(isOneLine()).toBe(false);
  });

  it("stays whole while something else holds its place, and on a start screen", () => {
    const { rerender } = render(
      <FrozenBarScope.Provider value={<p>Moving to another computer</p>}>
        <Pane rest={elsewhere} />
      </FrozenBarScope.Provider>,
    );
    expect(isOneLine()).toBe(false);
    expect(room()).toBe("");
    rerender(
      <FrozenBarScope.Provider value={undefined}>
        <Pane composer={{ presentation: undefined } as never} rest={elsewhere} />
      </FrozenBarScope.Provider>,
    );
    expect(isOneLine()).toBe(false);
  });
});

describe("the words over a box that opens and closes", () => {
  it("keep their place: the thread takes the room the box gives up", () => {
    const { rerender } = render(<Pane rest={elsewhere} />);
    expect(room()).toBe(`${String(WHOLE - LINE)}px`);
    rerender(<Pane />);
    expect(room()).toBe("");
    rerender(<Pane rest={elsewhere} />);
    expect(room()).toBe(`${String(WHOLE - LINE)}px`);
  });

  it("get the room back when the box itself goes and its pane stays", () => {
    const { rerender } = render(<Pane rest={elsewhere} />);
    expect(room()).toBe(`${String(WHOLE - LINE)}px`);
    rerender(<Pane bare rest={elsewhere} />);
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(room()).toBe("");
  });

  it("have the box, and what stands on it, glide to its new place", () => {
    const { rerender } = render(<Pane rest={elsewhere} />);
    // The first drawing is simply there.
    expect(animate).not.toHaveBeenCalled();

    rerender(<Pane />);
    expect(animate.mock.contexts).toEqual([box(), screen.getByTestId("card")]);
    expect(animate.mock.calls[0]?.[0]).toEqual([
      { translate: `0 ${String(WHOLE - LINE)}px` },
      { translate: "0 0" },
    ]);

    animate.mockClear();
    rerender(<Pane rest={elsewhere} />);
    expect(animate.mock.contexts).toEqual([box(), screen.getByTestId("card")]);
    expect(animate.mock.calls[0]?.[0]).toEqual([
      { translate: `0 ${String(LINE - WHOLE)}px` },
      { translate: "0 0" },
    ]);
  });

  it("have it change at once when motion is reduced", () => {
    document.documentElement.dataset["octantReducedMotion"] = "true";
    const { rerender } = render(<Pane rest={elsewhere} />);
    rerender(<Pane />);
    expect(isOneLine()).toBe(false);
    expect(animate).not.toHaveBeenCalled();
  });
});
