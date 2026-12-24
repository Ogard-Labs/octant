import { fireEvent, render, screen, within } from "@testing-library/react";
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
