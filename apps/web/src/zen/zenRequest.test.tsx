import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AttachmentStrip } from "../composer/AttachmentStrip";
import { noteWorkspaceCovered } from "../composer/composerControl";
import { ComposerInput } from "../composer/ComposerInput";
import { ThreadComposer } from "../composer/ThreadComposer";
import { PendingRequests } from "../transcript/PendingRequests";
import { ProviderApprovalPrompt } from "../transcript/ProviderApprovalPrompt";
import { ProviderQuestionCard } from "../transcript/ProviderQuestionCard";
import { AskAnswer, OctantApprovalCard } from "../ui/base/OctantApprovalCard";
import type { ZenRequestRoom } from "./zenGeometry";
import { ZenThreadElement, type ZenLiveThreadCard } from "./ZenThreadElement";
import { entry } from "./ZenThreadPicker.test-fixture";

/**
 * jsdom lays nothing out, so a test says how high the thread's card is and what
 * stands in it takes. A thread's surface is as high as what `data-shows` names.
 */
const TAKES = { card: 246, composer: 96, line: 42, conversation: 24 };
let takes = { ...TAKES };
let cardHeight = 0;
let longPart = 52;

const isSurface = (box: HTMLElement) => box.classList.contains("zen-thread-element__surface");

beforeEach(() => {
  takes = { ...TAKES };
  longPart = 52;
  noteWorkspaceCovered(true);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(function (
    this: HTMLElement,
  ) {
    return isSurface(this) ? cardHeight : 0;
  });
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (
    this: HTMLElement,
  ) {
    if (this.classList.contains("ask-card__body")) return longPart;
    if (!isSurface(this)) return 0;
    const shown = (this.dataset["shows"] ?? "").split(" ") as ReadonlyArray<keyof typeof TAKES>;
    return shown.reduce((sum, part) => sum + takes[part], 0);
  });
});

afterEach(() => {
  noteWorkspaceCovered(false);
  vi.restoreAllMocks();
});

interface ThreadProps {
  readonly ask?: ReactNode;
  /** What stands above the words in the composer. */
  readonly attached?: ReactNode;
  readonly onSend?: (message: string) => void;
}

function Thread(props: ThreadProps) {
  const [draft, setDraft] = useState("");
  return (
    <section>
      <div className="transcript-scroll">The reply so far.</div>
      <PendingRequests>{props.ask}</PendingRequests>
      <ThreadComposer
        chips={props.attached}
        className="thread-composer"
        input={
          <ComposerInput
            aria-label="Follow-up message"
            className="composer-input"
            onChange={({ currentTarget }) => setDraft(currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter") return;
              event.preventDefault();
              props.onSend?.(draft);
              setDraft("");
            }}
            value={draft}
          />
        }
        notices={[]}
        row={{ actions: { kind: "send", send: { ariaLabel: "Send", disabled: draft === "" } } }}
      />
    </section>
  );
}

const command = (
  <ProviderApprovalPrompt
    command="bun run migrate"
    declineWithReason={() => undefined}
    onAnswer={() => undefined}
    summary="Run the migration?"
  />
);
const signIn = (
  <OctantApprovalCard
    actions={<AskAnswer tone="proceed">Continue</AskAnswer>}
    context={<input aria-label="Token" type="password" />}
    kind="sign-in"
    label="Sign-in"
    summary="Preview deploy token"
  />
);

function pin(
  props: ThreadProps & {
    readonly onOpenThread?: ((thread: typeof entry) => void) | undefined;
  },
) {
  const onRoom = vi.fn<(room: ZenRequestRoom | undefined) => void>();
  const card = (live: ZenLiveThreadCard) => (
    <ZenThreadElement
      entry={entry}
      live={live}
      onOpenThread={"onOpenThread" in props ? props.onOpenThread : () => undefined}
      onRequestRoom={onRoom}
      sourceContext={entry.sourceContext}
    />
  );
  const streaming = (ask: ReactNode) =>
    card({ status: "streaming", surface: <Thread {...props} ask={ask} /> });
  const { container, rerender } = render(streaming(props.ask));
  const surface = () => container.querySelector<HTMLElement>(".zen-thread-element__surface");
  /** The thread's own view changes, and the card round it hears of it from the page alone. */
  const change = async (next: ReactNode) => {
    rerender(next);
    await act(async () => undefined);
  };
  return {
    onRoom,
    surface,
    shows: () => surface()?.dataset["shows"],
    ask: (ask: ReactNode) => change(streaming(ask)),
    pause: () => change(card({ status: "paused", reason: "budget" })),
  };
}
const FILE = { id: "file-1", name: "orders.csv" };
const theLine = (name: string) => screen.queryByRole("button", { name });
const theField = () => screen.getByRole("textbox", { name: "Follow-up message" });
const LINE = "Permission. Run the migration? Open thread";

describe("a request in a thread's card on the desk", () => {
  it.each([
    [480, "card composer conversation"],
    [400, "card composer"],
    [330, "card conversation"],
    [250, "card"],
    [230, "line composer conversation"],
    [200, "line composer"],
    [100, "line"],
  ])("is shown, in %d pixels, as %s", (height, shown) => {
    // The conversation gives way first, then the composer, and the request last.
    cardHeight = height;
    expect(pin({ ask: command }).shows()).toBe(shown);
  });

  it("is said in one line that opens the thread where its card has no room for it", async () => {
    cardHeight = 100;
    const onOpenThread = vi.fn();
    pin({ ask: command, onOpenThread });
    const line = theLine(LINE);
    expect(line).toHaveTextContent("Run the migration?Open thread");
    // The question is cut before what the line does, and read whole on hover.
    expect(line).toHaveAttribute("title", "Run the migration?");
    await userEvent.setup().click(line as HTMLElement);
    expect(onOpenThread).toHaveBeenCalledExactlyOnceWith(entry);
  });

  it("tells the desk what it takes while it waits, and nothing once it is answered", async () => {
    cardHeight = 300;
    const thread = pin({});
    expect(thread.shows()).toBeUndefined();
    expect(theLine(LINE)).toBeNull();
    await thread.ask(command);
    expect(thread.shows()).toBe("card");
    // All of it with a little room round it, or no less than what it takes.
    expect(thread.onRoom).toHaveBeenLastCalledWith({ least: 246, whole: 262 });
    await thread.ask(undefined);
    expect(thread.shows()).toBeUndefined();
    expect(thread.onRoom).toHaveBeenLastCalledWith(undefined);
  });

  it("asks for nothing while its card is paused, and is gone if it was answered meanwhile", async () => {
    cardHeight = 100;
    const thread = pin({ ask: command });
    expect(thread.onRoom).toHaveBeenLastCalledWith({ least: 246, whole: 262 });
    await thread.pause();
    expect(thread.onRoom).toHaveBeenLastCalledWith(undefined);
    await thread.ask(undefined);
    expect(thread.shows()).toBeUndefined();
    expect(theLine(LINE)).toBeNull();
    await thread.ask(command);
    expect(thread.shows()).toBe("line");
    expect(theLine(LINE)).not.toBeNull();
  });

  it("may scroll its long part, but never a field it is answered in", async () => {
    cardHeight = 300;
    takes.card = 454;
    longPart = 260;
    const thread = pin({ ask: command });
    // 110 of the 260 are in view, and every answer is.
    expect(thread.onRoom).toHaveBeenLastCalledWith({ least: 304, whole: 470 });
    expect(thread.shows()).toBe("line composer conversation");
    await thread.ask(<div key="sign-in">{signIn}</div>);
    expect(theLine("Sign-in. Preview deploy token. Open thread")).not.toBeNull();
    expect(thread.onRoom).toHaveBeenLastCalledWith({ least: 454, whole: 470 });
  });

  it("waits as a line while a message is being written, and as a card once that is left", async () => {
    cardHeight = 300;
    const thread = pin({});
    await userEvent.setup().type(theField(), "Go on, please");
    await thread.ask(command);
    expect(thread.shows()).toBe("line composer conversation");
    expect(theField()).toHaveFocus();
    act(() => theField().blur());
    expect(thread.shows()).toBe("card");
  });

  it("waits for a file without words, and comes forward once the message is sent", async () => {
    cardHeight = 300;
    const user = userEvent.setup();
    const files = <AttachmentStrip attachments={[FILE]} label="Files" placement="composer" />;
    const withFile = pin({ attached: files });
    await user.click(theField());
    await withFile.ask(command);
    expect(withFile.shows()).toBe("line composer conversation");
    cleanup();

    const onSend = vi.fn();
    const thread = pin({ onSend });
    await user.type(theField(), "Go on, please");
    await thread.ask(command);
    expect(thread.shows()).toBe("line composer conversation");
    await user.keyboard("{Enter}");
    expect(onSend).toHaveBeenCalledExactlyOnceWith("Go on, please");
    await waitFor(() => expect(thread.shows()).toBe("card"));
  });

  it("takes the place of an empty field, where no key answers it, and gives the caret back", async () => {
    cardHeight = 300;
    const user = userEvent.setup();
    const onAnswer = vi.fn();
    const onSend = vi.fn();
    const thread = pin({ onSend });
    await user.click(theField());
    await thread.ask(
      <ProviderQuestionCard
        onAnswer={onAnswer}
        options={[{ label: "bun" }, { label: "npm" }]}
        prompt="Which package manager?"
      />,
    );
    expect(thread.shows()).toBe("card");
    expect(thread.surface()).toHaveFocus();
    await user.keyboard("1y {Enter}{Escape}{Backspace}{Delete}{ArrowDown}{ArrowRight}");
    expect(thread.surface()).toHaveFocus();
    expect(screen.getByRole("radio", { name: /bun/ })).not.toBeChecked();
    expect(onAnswer).not.toHaveBeenCalled();
    expect(onSend).not.toHaveBeenCalled();
    // The answers are the next stops of the keyboard, and the field is back after them.
    while (!screen.getByRole("radio", { name: /bun/ }).matches(":focus")) await user.tab();
    await user.keyboard("1");
    expect(screen.getByRole("radio", { name: /bun/ })).toBeChecked();
    await thread.ask(undefined);
    expect(theField()).toHaveFocus();
    await user.keyboard("Thanks");
    expect(theField()).toHaveTextContent("Thanks");
  });

  it("gives the caret back when it is folded with the keyboard", async () => {
    cardHeight = 300;
    const user = userEvent.setup();
    const thread = pin({});
    await user.click(theField());
    await thread.ask(command);
    while (!screen.getByRole("button", { name: "Fold this request" }).matches(":focus"))
      await user.tab();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(thread.shows()).toBeUndefined());
    expect(theField()).toHaveFocus();
  });

  it("does not call back a person who has gone elsewhere on the desk", async () => {
    cardHeight = 300;
    const user = userEvent.setup();
    render(<button type="button">Another card</button>);
    const thread = pin({});
    await user.click(theField());
    await thread.ask(command);
    const elsewhere = screen.getByRole("button", { name: "Another card" });
    act(() => elsewhere.focus());
    // An answer pressed over there is gone as well, and leaves the caret on nothing.
    act(() => elsewhere.blur());
    await thread.ask(undefined);
    expect(document.body).toHaveFocus();
  });

  it("is left as it is while the person answers in it", async () => {
    cardHeight = 300;
    const user = userEvent.setup();
    const thread = pin({});
    await thread.ask(command);
    // A reason to write makes the card higher than the room there is.
    takes.card = 420;
    await user.click(screen.getByRole("button", { name: "Decline with a reason" }));
    expect(screen.getByRole("textbox", { name: "Why you decline, for the agent" })).toHaveFocus();
    await act(async () => undefined);
    expect(thread.shows()).toBe("card");
    expect(thread.onRoom).toHaveBeenLastCalledWith({ least: 246, whole: 262 });
  });

  it("gives the thread its card back while the person has folded it", async () => {
    cardHeight = 300;
    const user = userEvent.setup();
    const thread = pin({ ask: command });
    await user.click(screen.getByRole("button", { name: "Fold this request" }));
    await waitFor(() => expect(thread.shows()).toBeUndefined());
    expect(thread.onRoom).toHaveBeenLastCalledWith(undefined);
    expect(theLine(LINE)).toBeNull();
    await user.click(screen.getByRole("button", { name: /Waiting for you/ }));
    await waitFor(() => expect(thread.shows()).toBe("card"));
  });

  it("stays a card that scrolls where nothing can open its thread", () => {
    cardHeight = 100;
    expect(pin({ ask: command, onOpenThread: undefined }).shows()).toBe("card");
    expect(theLine(LINE)).toBeNull();
  });

  it("ends a part that scrolls in the middle of a line, so more is seen to follow", async () => {
    cardHeight = 300;
    longPart = 70;
    // Three answers 40 apart in a part 70 high: its edge falls between two.
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(100);
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({ bottom: 70 } as DOMRect);
    const answers = [0, 40, 80].map((top) => ({ height: 20, top }) as DOMRect);
    Range.prototype.getClientRects = () => answers as unknown as DOMRectList;
    try {
      await pin({}).ask(command);
    } finally {
      Reflect.deleteProperty(Range.prototype, "getClientRects");
    }
    const part = screen.getByText("bun run migrate").closest<HTMLElement>(".ask-card__body");
    expect(part?.style.maxHeight).toBe("50px");
    // And it fades there, as every list that scrolls does.
    expect(part).toHaveClass("scroll-fade");
  });
});
