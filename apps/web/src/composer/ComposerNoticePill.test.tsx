import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useComposerNoticeSink, type ComposerNoticeItem } from "./ComposerNotice";
import { ComposerNoticePill } from "./ComposerNoticePill";
import { ComposerNotices } from "./composerNotices.test-support";
// Loaded up front: the first load of the lazy half can outlast a findBy wait.
import "./ComposerNoticeList";

const pill = () => document.querySelector<HTMLElement>(".thread-pill");
const shown = () => document.querySelector<HTMLElement>(".thread-pill__words");

function draw(notices: ReadonlyArray<ComposerNoticeItem>) {
  return render(<ComposerNoticePill idPrefix="composer" notices={notices} />);
}

describe("what a composer has to say", () => {
  afterEach(() => vi.restoreAllMocks());

  it("keeps one empty slot while there is nothing to say", () => {
    const { container } = draw([]);
    expect(container.querySelector(".composer-notices")).toBeEmptyDOMElement();
  });

  it("names what failed first and says the rest on the same line", () => {
    draw([
      {
        key: "file",
        tone: "danger",
        title: "Couldn't attach forecast.mov",
        text: "Convert it first.",
      },
    ]);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Couldn't attach forecast.mov. Convert it first.",
    );
    expect(pill()).toHaveAttribute("data-tone", "danger");
    // One line that says it all has nothing more to open and no cross.
    expect(within(pill() as HTMLElement).queryByRole("button")).toBeNull();
  });

  it("shows why Send is held before a failure, and marks the worse message behind the count", () => {
    draw([
      { key: "failure", tone: "danger", text: "Couldn't pin the thread." },
      { key: "held", tone: "warning", holdsSend: true, text: "Choose a model to send." },
      { key: "fact", tone: "neutral", text: "Files were restored." },
    ]);
    expect(shown()).toHaveTextContent("Choose a model to send.");
    const more = screen.getByRole("button", { name: "Show all 3 messages" });
    expect(more).toHaveTextContent("+2");
    expect(more.querySelector(".composer-notice__worse")).not.toBeNull();
  });

  it("opens every message in full, the shown one first, each with its own buttons", async () => {
    const user = userEvent.setup();
    const retry = vi.fn();
    const undo = vi.fn();
    draw([
      {
        key: "fact",
        tone: "neutral",
        title: "Files restored",
        text: "The last turn's edits are undone.",
        action: (
          <button onClick={undo} type="button">
            Undo restore
          </button>
        ),
      },
      {
        key: "failure",
        tone: "danger",
        title: "Couldn't pin the thread",
        text: "This computer did not answer.",
        action: (
          <button onClick={retry} type="button">
            Try again
          </button>
        ),
      },
    ]);
    const before = pill()?.outerHTML.includes("Undo restore");
    expect(before).toBe(false);
    await user.click(screen.getByRole("button", { name: "Show all 2 messages" }));
    const messages = await screen.findAllByRole("group");
    expect(messages.map((message) => message.getAttribute("aria-label"))).toEqual([
      "Couldn't pin the thread",
      "Files restored",
    ]);
    expect(messages[1]).toHaveTextContent("The last turn's edits are undone.");
    await user.click(
      within(messages[1] as HTMLElement).getByRole("button", { name: "Undo restore" }),
    );
    expect(undo).toHaveBeenCalledOnce();
    // Nothing opened in place: the pill is the one line it was.
    expect(document.querySelectorAll(".thread-pill")).toHaveLength(1);
  });

  it("counts its messages while they stand open above it, and repeats none of them", async () => {
    const user = userEvent.setup();
    draw([
      {
        key: "failure",
        tone: "danger",
        title: "Couldn't pin the thread",
        text: "Try again.",
        action: <button type="button">Try again</button>,
        onDismiss: vi.fn(),
      },
      { key: "fact", tone: "neutral", text: "Files were restored." },
    ]);
    const alert = screen.getByRole("alert");
    const line = () => within(pill() as HTMLElement);
    expect(shown()).toBe(alert);

    await user.click(screen.getByRole("button", { name: "Show all 2 messages" }));
    expect(shown()).toHaveTextContent(/^2 messages$/);
    // What is offered, and putting it away, stand with the message itself.
    expect(line().queryByRole("button", { name: "Try again" })).toBeNull();
    expect(line().queryByRole("button", { name: "Dismiss" })).toBeNull();
    // It is the element it was, so nothing is announced a second time.
    expect(document.querySelector("[role=alert]")).toBe(alert);

    await user.keyboard("{Escape}");
    expect(shown()).toBe(alert);
    expect(line().getByRole("button", { name: "Try again" })).toBeVisible();
    expect(line().getByRole("button", { name: "Dismiss" })).toBeVisible();
  });

  it.each([
    { where: "over the box", start: false, closed: "up", open: "down" },
    { where: "under a start screen's box", start: true, closed: "down", open: "up" },
  ])(
    "points its arrow $closed to where the messages open $where, and $open while they stand there",
    async ({ start, closed, open }) => {
      const user = userEvent.setup();
      render(
        <ComposerNoticePill
          idPrefix="composer"
          notices={[
            { key: "failure", tone: "danger", text: "Couldn't pin the thread." },
            { key: "fact", tone: "neutral", text: "Files were restored." },
          ]}
          start={start}
        />,
      );
      const more = screen.getByRole("button", { name: "Show all 2 messages" });
      const arrow = (way: string) => more.querySelector(`.octant-icon-chevron-${way}`);
      expect(arrow(closed)).not.toBeNull();
      expect(arrow(open)).toBeNull();
      await user.click(more);
      expect(arrow(open)).not.toBeNull();
      expect(arrow(closed)).toBeNull();
      await user.keyboard("{Escape}");
      expect(arrow(closed)).not.toBeNull();
    },
  );

  it("keeps an answer that grants access in the popover, under the words that say what it grants", async () => {
    const user = userEvent.setup();
    const allow = vi.fn();
    draw([
      {
        key: "sandbox",
        tone: "warning",
        title: "Blocked by sandbox",
        text: "The command wrote outside the thread's folder.",
        moreLabel: "Review",
        more: (
          <button onClick={allow} type="button">
            Allow for this session
          </button>
        ),
      },
    ]);
    expect(screen.queryByRole("button", { name: "Allow for this session" })).toBeNull();
    const review = screen.getByRole("button", { name: /^Review\./ });
    expect(review).toHaveTextContent("Review");
    await user.click(review);
    const message = await screen.findByRole("group", { name: "Blocked by sandbox" });
    const text = message.textContent ?? "";
    expect(text.indexOf("outside the thread's folder")).toBeLessThan(
      text.indexOf("Allow for this session"),
    );
    // Opening it moves the keyboard into the popover, never onto the answer.
    expect(screen.getByRole("button", { name: "Allow for this session" })).not.toHaveFocus();
    await user.keyboard("{Escape}");
    expect(allow).not.toHaveBeenCalled();
    expect(review).toHaveFocus();
  });

  it("offers the whole message when the line cuts it", async () => {
    vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(900);
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(320);
    draw([{ key: "long", tone: "neutral", text: "A sentence longer than the line it stands on." }]);
    expect(await screen.findByRole("button", { name: "Show the whole message" })).toBeVisible();
  });

  it("puts a message away with its cross, brings the next one forward and gives the keyboard back to the prompt", async () => {
    function Composer() {
      const [gone, setGone] = useState<ReadonlyArray<string>>([]);
      const notices: ReadonlyArray<ComposerNoticeItem> = [
        {
          key: "failure",
          tone: "danger" as const,
          text: "Couldn't pin the thread.",
          onDismiss: () => setGone((current) => [...current, "failure"]),
        },
        {
          key: "fact",
          tone: "neutral" as const,
          text: "Files were restored.",
          onDismiss: () => setGone((current) => [...current, "fact"]),
        },
      ].filter((notice) => !gone.includes(notice.key));
      return (
        <div className="composer">
          <ComposerNoticePill idPrefix="composer" notices={notices} />
          <textarea aria-label="Message" className="composer-input" />
        </div>
      );
    }
    const user = userEvent.setup();
    render(<Composer />);
    await user.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(shown()).toHaveTextContent("Files were restored.");
    screen.getByRole("button", { name: "Dismiss" }).focus();
    await user.keyboard("{Enter}");
    expect(pill()).toBeNull();
    await vi.waitFor(() => expect(screen.getByRole("textbox", { name: "Message" })).toHaveFocus());
  });

  describe("when what the keyboard was on goes", () => {
    /** A composer whose messages each leave when they are dealt with. */
    function Composer(props: { readonly notices: ReadonlyArray<ComposerNoticeItem> }) {
      const [gone, setGone] = useState<ReadonlyArray<string>>([]);
      return (
        <div className="composer">
          <ComposerNoticePill
            idPrefix="composer"
            notices={props.notices
              .filter((notice) => !gone.includes(notice.key))
              .map((notice) => ({
                ...notice,
                onDismiss: () => setGone((current) => [...current, notice.key]),
              }))}
          />
          <textarea aria-label="Message" className="composer-input" />
        </div>
      );
    }
    const prompt = () => screen.getByRole("textbox", { name: "Message" });

    it("gives it to the prompt after the last message is put away in the popover", async () => {
      const user = userEvent.setup();
      const more = <button type="button">Allow for this session</button>;
      render(
        <Composer
          notices={[{ key: "one", tone: "warning", text: "Blocked", moreLabel: "Review", more }]}
        />,
      );
      screen.getByRole("button", { name: /^Review/ }).focus();
      await user.keyboard("{Enter}");
      const message = await screen.findByRole("group");
      within(message).getByRole("button", { name: "Dismiss" }).focus();
      await user.keyboard("{Enter}");
      expect(pill()).toBeNull();
      await vi.waitFor(() => expect(prompt()).toHaveFocus());
    });

    it("gives it to the pill's cross when its chevron went while the popover was open", async () => {
      const user = userEvent.setup();
      render(
        <Composer
          notices={[
            { key: "one", tone: "warning", title: "One", text: "A warning" },
            { key: "two", tone: "warning", title: "Two", text: "Another" },
          ]}
        />,
      );
      screen.getByRole("button", { name: "Show all 2 messages" }).focus();
      await user.keyboard("{Enter}");
      const message = await screen.findByRole("group", { name: "One" });
      within(message).getByRole("button", { name: "Dismiss" }).focus();
      await user.keyboard("{Enter}");
      expect(await screen.findAllByRole("group")).toHaveLength(1);
      await user.keyboard("{Escape}");
      await vi.waitFor(() =>
        expect(
          within(pill() as HTMLElement).getByRole("button", { name: "Dismiss" }),
        ).toHaveFocus(),
      );
    });

    it("gives it to the prompt when the message's own button dealt with it, after a wait", async () => {
      const user = userEvent.setup();
      let restored: () => void = () => undefined;
      function Archived() {
        const [state, setState] = useState<"archived" | "busy" | "back">("archived");
        restored = () => setState("back");
        const restore = (
          <button disabled={state === "busy"} onClick={() => setState("busy")} type="button">
            Restore
          </button>
        );
        return (
          <div className="composer">
            <ComposerNoticePill
              idPrefix="composer"
              notices={
                state === "back"
                  ? []
                  : [{ key: "archived", tone: "neutral", text: "Archived.", action: restore }]
              }
            />
            <textarea aria-label="Message" className="composer-input" />
          </div>
        );
      }
      render(<Archived />);
      screen.getByRole("button", { name: "Restore" }).focus();
      await user.keyboard("{Enter}");
      act(() => restored());
      await vi.waitFor(() => expect(prompt()).toHaveFocus());
    });

    it("leaves it alone after a press with the pointer, so no phone brings up its keyboard", async () => {
      const user = userEvent.setup();
      render(<Composer notices={[{ key: "one", tone: "warning", text: "A warning" }]} />);
      await user.click(screen.getByRole("button", { name: "Dismiss" }));
      expect(pill()).toBeNull();
      await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
      expect(prompt()).not.toHaveFocus();
    });
  });

  it("gives the words the button's room in a narrow composer, and keeps it in the popover", async () => {
    const restore = <button type="button">Open in browser</button>;
    const notice: ComposerNoticeItem = {
      key: "sent",
      tone: "neutral",
      text: "Octant sent the link to your browser, which did not answer.",
      action: restore,
    };
    let composer = 366;
    // The words are cut whether or not the button stands beside them.
    vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(900);
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.classList.contains("composer-notices") ? composer : 160;
    });
    const user = userEvent.setup();
    const { unmount } = draw([notice]);
    expect(
      within(pill() as HTMLElement).queryByRole("button", { name: "Open in browser" }),
    ).toBeNull();
    await user.click(screen.getByRole("button", { name: "Show the whole message" }));
    const message = await screen.findByRole("group");
    expect(within(message).getByRole("button", { name: "Open in browser" })).toBeVisible();
    unmount();

    composer = 800;
    draw([notice]);
    expect(
      within(pill() as HTMLElement).getByRole("button", { name: "Open in browser" }),
    ).toBeVisible();
  });

  it("has no cross where the message must stay until it is dealt with", () => {
    draw([{ key: "held", tone: "warning", holdsSend: true, text: "Choose a model to send." }]);
    expect(screen.queryByRole("button", { name: "Dismiss" })).toBeNull();
  });

  it("says a message once: it is the same element when another one takes the line", () => {
    const first: ComposerNoticeItem = { key: "a", tone: "warning", text: "A warning" };
    const second: ComposerNoticeItem = { key: "b", tone: "danger", text: "A refusal" };
    const { rerender } = draw([first]);
    const announced = screen.getByRole("alert");
    rerender(<ComposerNoticePill idPrefix="composer" notices={[first, second]} />);
    expect(shown()).toHaveTextContent("A refusal");
    expect(screen.getAllByRole("alert")[0]).toBe(announced);
    expect(announced).toHaveTextContent("A warning");
  });

  it("leaves a passing message to the quiet line where no composer stands around it", () => {
    const passing: ComposerNoticeItem = {
      key: "connection",
      tone: "neutral",
      transient: true,
      text: "Reconnected",
    };
    const { rerender } = render(
      <ComposerNoticePill alone idPrefix="read-only" notices={[passing]} />,
    );
    expect(screen.getByRole("status")).toHaveTextContent("Reconnected");
    expect(pill()).toBeNull();
    rerender(
      <ComposerNoticePill
        alone
        idPrefix="read-only"
        notices={[passing, { key: "archived", tone: "neutral", text: "This thread is archived." }]}
      />,
    );
    expect(shown()).toHaveTextContent("This thread is archived.");
    // The passing one is not counted behind the pill either.
    expect(within(pill() as HTMLElement).queryByRole("button")).toBeNull();
    expect(document.querySelector(".composer-progress__line")).toHaveTextContent("Reconnected");
  });

  it("takes a message from a part inside the composer and redraws its button when that changes", () => {
    function Part() {
      const [busy, setBusy] = useState(false);
      useComposerNoticeSink(
        "part",
        {
          key: "part",
          tone: "warning",
          text: "The turn was interrupted.",
          action: (
            <button disabled={busy} onClick={() => setBusy(true)} type="button">
              {busy ? "Resuming…" : "Resume"}
            </button>
          ),
        },
        String(busy),
      );
      return null;
    }
    render(
      <ComposerNotices>
        <Part />
      </ComposerNotices>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Resume" }));
    expect(screen.getByRole("button", { name: "Resuming…" })).toBeDisabled();
  });
});
