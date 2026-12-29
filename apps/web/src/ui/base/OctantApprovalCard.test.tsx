import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState, type FormEvent } from "react";
import { describe, expect, it, vi } from "vitest";
import { AskAnswer, AskStack, AskWell, OctantApprovalCard } from "./OctantApprovalCard";

function Card(props: { readonly label: string; readonly kind?: "question" | "sign-in" }) {
  return (
    <OctantApprovalCard
      actions={
        <>
          <AskAnswer tone="way-out">Deny</AskAnswer>
          <AskAnswer tone="quiet">Remember for this Project</AskAnswer>
          <AskAnswer tone="proceed">Allow once</AskAnswer>
        </>
      }
      context={
        <div aria-label="The call it asks about" role="group">
          bun run test
        </div>
      }
      detail="This thread asks before it runs commands."
      {...(props.kind === undefined ? {} : { kind: props.kind })}
      label={props.label}
      summary="Run this command?"
      where={<span>~/Repos/octant</span>}
    />
  );
}

describe("the card every ask is drawn on", () => {
  it("puts the kind, the question, what it is about and the answers in that order, with the approving answer last", () => {
    render(<Card label="Provider approval" />);
    const card = screen.getByRole("group", { name: "Provider approval" });
    const text = card.textContent ?? "";
    const at = (part: string) => text.indexOf(part);
    expect(at("Permission")).toBe(0);
    expect(at("Permission")).toBeLessThan(at("Run this command?"));
    expect(at("Run this command?")).toBeLessThan(at("This thread asks before it runs commands."));
    expect(at("This thread asks before it runs commands.")).toBeLessThan(at("bun run test"));
    expect(at("bun run test")).toBeLessThan(at("~/Repos/octant"));
    expect(at("~/Repos/octant")).toBeLessThan(at("Deny"));
    const answers = within(card).getAllByRole("button");
    expect(answers.map((button) => [button.textContent, button.dataset.variant])).toEqual([
      ["Deny", "ghost"],
      ["Remember for this Project", "secondary"],
      ["Allow once", "solid"],
    ]);
  });

  it("answers one request to a double click, not the next that takes its place", async () => {
    const user = userEvent.setup();
    const answered = vi.fn();
    const opened = vi.fn();
    function Waiting() {
      const [requests, setRequests] = useState(["first", "second"]);
      return (
        <div onClick={opened} role="presentation">
          <AskAnswer
            onClick={(event) => {
              event.stopPropagation();
              answered(requests[0]);
              setRequests(requests.slice(1));
            }}
            tone="proceed"
          >
            Allow once
          </AskAnswer>
        </div>
      );
    }
    render(<Waiting />);
    const allow = screen.getByRole("button", { name: "Allow once" });
    await user.dblClick(allow);
    expect(answered).toHaveBeenCalledExactlyOnceWith("first");
    // The row it stands in does not take the press either.
    expect(opened).not.toHaveBeenCalled();
    fireEvent.click(allow);
    expect(answered).toHaveBeenLastCalledWith("second");
  });

  it("sends no form to the second press of a double click", () => {
    const sent = vi.fn((event: FormEvent) => event.preventDefault());
    render(
      <form onSubmit={sent}>
        <AskAnswer tone="proceed" type="submit">
          Send answers
        </AskAnswer>
      </form>,
    );
    const send = screen.getByRole("button", { name: "Send answers" });
    fireEvent.click(send, { detail: 2 });
    expect(sent).not.toHaveBeenCalled();
    fireEvent.click(send, { detail: 1 });
    expect(sent).toHaveBeenCalledTimes(1);
  });

  it("names the kind of ask in its head", () => {
    render(
      <>
        <Card kind="question" label="Question card" />
        <Card kind="sign-in" label="Sign-in card" />
      </>,
    );
    expect(screen.getByRole("group", { name: "Question card" })).toHaveTextContent(/^Question/);
    expect(screen.getByRole("group", { name: "Sign-in card" })).toHaveTextContent(/^Sign-in/);
  });

  it("says nothing of its place when it waits alone", () => {
    render(
      <AskStack>
        <Card label="Only one" />
      </AskStack>,
    );
    expect(screen.getByRole("group", { name: "Only one" })).not.toHaveTextContent(/of \d/);
  });

  it("shows one request across nested groups and keeps the visible request as others arrive or leave", async () => {
    const user = userEvent.setup();
    const stack = (first: boolean, last: boolean) => (
      <AskStack>
        {first ? <Card label="Asked first" /> : null}
        <section>
          <Card label="Asked by a tool" />
        </section>
        {last ? <Card label="Asked last" /> : null}
      </AskStack>
    );
    const { rerender } = render(stack(false, true));
    const current = (name: string) => screen.getByRole("group", { name });
    const previous = () => screen.getByRole("button", { name: "Previous request" });
    const next = () => screen.getByRole("button", { name: "Next request" });
    expect(current("Asked by a tool")).toHaveTextContent("1 of 2 waiting on you");
    expect(screen.queryByRole("group", { name: "Asked last" })).toBeNull();
    expect(previous()).toBeDisabled();
    await user.click(next());
    expect(current("Asked last")).toHaveTextContent("2 of 2 waiting on you");
    expect(next()).toBeDisabled();

    rerender(stack(true, true));
    expect(current("Asked last")).toHaveTextContent("3 of 3 waiting on you");
    await user.click(previous());
    expect(current("Asked by a tool")).toHaveTextContent("2 of 3 waiting on you");
    await user.click(next());
    rerender(stack(true, false));
    expect(current("Asked by a tool")).toHaveTextContent("2 of 2 waiting on you");
    rerender(stack(false, false));
    expect(screen.queryByRole("button", { name: "Next request" })).toBeNull();
    expect(current("Asked by a tool")).not.toHaveTextContent(/waiting on you/);
  });

  it("keeps drafts mounted and moves keyboard focus to the new request without answering it", async () => {
    const user = userEvent.setup();
    const answer = vi.fn();
    render(
      <AskStack>
        <OctantApprovalCard
          label="First question"
          kind="question"
          summary="What changed?"
          context={<input aria-label="Your answer" />}
        />
        <OctantApprovalCard
          label="Second request"
          summary="Run the tests?"
          actions={
            <AskAnswer tone="quiet" onClick={answer}>
              Allow for this session
            </AskAnswer>
          }
        />
      </AskStack>,
    );
    const field = screen.getByRole("textbox", { name: "Your answer" });
    await user.type(field, "Notes");
    screen.getByRole("button", { name: "Next request" }).focus();
    await user.keyboard("{Enter}");
    expect(field).not.toBeVisible();
    const card = screen.getByRole("group", { name: "Second request" });
    expect(card.contains(document.activeElement)).toBe(true);
    await user.keyboard("{Enter}");
    expect(answer).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Previous request" }));
    expect(screen.getByRole("textbox")).toBe(field);
    expect(field).toHaveValue("Notes");
  });

  describe("folded to one line", () => {
    const fold = () => screen.getByRole("button", { name: "Fold this request" });

    function Asks(props: {
      readonly answer?: () => void;
      readonly count?: number;
      readonly opening?: string;
    }) {
      return (
        <AskStack opening={props.opening}>
          {Array.from({ length: props.count ?? 1 }, (_, index) => (
            <OctantApprovalCard
              actions={
                <AskAnswer onClick={props.answer} tone="proceed">
                  Send
                </AskAnswer>
              }
              context={<input aria-label={`Answer ${String(index + 1)}`} />}
              key={index}
              kind="question"
              label={`Request ${String(index + 1)}`}
              summary={`Which port ${String(index + 1)}?`}
            />
          ))}
        </AskStack>
      );
    }

    it("says the kind, the question and that it still waits, and opens on the same half-written answer", async () => {
      const user = userEvent.setup();
      render(<Asks />);
      await user.type(screen.getByRole("textbox", { name: "Answer 1" }), "8080, or");
      await user.click(fold());

      const line = screen.getByRole("button", {
        name: "Question. Which port 1? Waiting for you",
      });
      expect(line).toHaveTextContent("Waiting for you");
      expect(line).toHaveFocus();
      expect(screen.queryByRole("group", { name: "Request 1" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Send" })).toBeNull();

      await user.click(line);
      const card = screen.getByRole("group", { name: "Request 1" });
      expect(card).toContainElement(document.activeElement as HTMLElement);
      expect(screen.getByRole("textbox", { name: "Answer 1" })).toHaveValue("8080, or");
      expect(screen.queryByRole("button", { name: /Waiting for you/ })).toBeNull();
    });

    it("is never an answer: folding, Escape and opening again send nothing", async () => {
      const user = userEvent.setup();
      const answer = vi.fn();
      render(<Asks answer={answer} />);
      screen.getByRole("textbox", { name: "Answer 1" }).focus();
      await user.keyboard("{Escape}");
      expect(screen.getByRole("group", { name: "Request 1" })).toBeVisible();
      fold().focus();
      await user.keyboard("{Enter}");
      await user.keyboard("{Escape}");
      expect(screen.getByRole("button", { name: /Waiting for you/ })).toBeVisible();
      await user.keyboard("{Enter}");
      // The press that opened it lands on the card's head, not on an answer.
      await user.keyboard("{Enter}");
      expect(answer).not.toHaveBeenCalled();
    });

    it("keeps the count while more arrive or settle, says it aloud, and stays folded", async () => {
      const user = userEvent.setup();
      const { rerender } = render(<Asks count={2} />);
      await user.click(screen.getByRole("button", { name: "Next request" }));
      await user.click(fold());
      expect(screen.getByRole("button", { name: /Waiting for you, 2 of 2$/ })).toHaveTextContent(
        "Which port 2?",
      );
      const said = screen.getByRole("status");
      expect(said).toHaveTextContent("2 requests waiting for you");

      rerender(<Asks count={3} />);
      expect(screen.getByRole("button", { name: /Waiting for you, 2 of 3$/ })).toBeVisible();
      expect(screen.getByRole("status")).toBe(said);
      expect(said).toHaveTextContent("3 requests waiting for you");

      rerender(<Asks count={1} />);
      expect(screen.getByRole("button", { name: /Which port 1\? Waiting for you$/ })).toBeVisible();
      expect(said).toHaveTextContent("1 request waiting for you");
    });

    it("opens again when the thread is opened again, without taking the keyboard", async () => {
      const user = userEvent.setup();
      const { rerender } = render(<Asks opening="thread:shown" />);
      await user.click(fold());
      rerender(<Asks opening="thread:shown" />);
      expect(screen.getByRole("button", { name: /Waiting for you/ })).toBeVisible();
      rerender(<Asks opening="thread:covered" />);
      rerender(<Asks opening="thread:shown" />);
      const card = screen.getByRole("group", { name: "Request 1" });
      expect(card).toBeVisible();
      expect(card).not.toContainElement(document.activeElement as HTMLElement);
    });

    it("draws the next request as a card once the folded one was the last", async () => {
      const user = userEvent.setup();
      const { container, rerender } = render(<Asks />);
      await user.click(fold());
      rerender(<Asks count={0} />);
      expect(container.querySelector(".ask-stack")).toBeEmptyDOMElement();
      rerender(<Asks />);
      expect(screen.getByRole("group", { name: "Request 1" })).toBeVisible();
    });

    it("offers no way to fold a card that stands in no stack", () => {
      render(<Card label="On a page" />);
      expect(screen.queryByRole("button", { name: "Fold this request" })).toBeNull();
    });
  });

  it("never takes the keyboard from the composer when it appears", () => {
    function Thread() {
      const [asked, setAsked] = useState(false);
      return (
        <>
          <AskStack>{asked ? <Card label="New ask" /> : null}</AskStack>
          <textarea aria-label="Message" onChange={() => setAsked(true)} />
        </>
      );
    }
    render(<Thread />);
    const message = screen.getByRole("textbox", { name: "Message" });
    message.focus();
    // A card arrives while the person types.
    fireEvent.change(message, { target: { value: "a" } });
    expect(screen.queryByRole("group", { name: "New ask" })).not.toBeNull();
    expect(message).toHaveFocus();
  });

  it("draws nothing in the stack while nothing asks, and names the stack once something does", () => {
    const { container, rerender } = render(<AskStack>{null}</AskStack>);
    expect(container.querySelector(".ask-stack")).toBeEmptyDOMElement();
    rerender(
      <AskStack>
        <Card label="Only one" />
      </AskStack>,
    );
    expect(screen.getByRole("group", { name: "Waiting on you" })).toContainElement(
      screen.getByRole("group", { name: "Only one" }),
    );
  });

  it("keeps Show all under a long command while its card is not drawn", () => {
    let box = { scrollHeight: 280, clientHeight: 60 };
    let resized = () => undefined as void;
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(tell: () => void) {
          resized = tell;
        }
        observe() {}
        disconnect() {}
      },
    );
    for (const size of ["scrollHeight", "clientHeight"] as const)
      vi.spyOn(HTMLElement.prototype, size, "get").mockImplementation(() => box[size]);
    render(<AskWell label="The call it asks about" text="bun run migrate --table orders" />);
    const showAll = () => screen.queryByRole("button", { name: "Show all" });
    const becomes = (next: typeof box) => {
      box = next;
      act(resized);
    };
    expect(showAll()).toBeInTheDocument();
    // Folded away it has no size, which says nothing about its text.
    becomes({ scrollHeight: 0, clientHeight: 0 });
    expect(showAll()).toBeInTheDocument();
    becomes({ scrollHeight: 60, clientHeight: 60 });
    expect(showAll()).toBeNull();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("offers a quiet Copy button on copyable command wells and copies the full text", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });

    const { rerender } = render(<AskWell label="Why the agent asks" text="Needs write access." />);
    expect(screen.queryByRole("button", { name: /^Copy / })).toBeNull();

    rerender(
      <AskWell
        copyable
        label="The call it asks about"
        text="git push -u origin feature/ask-card-material-match"
      />,
    );
    const copy = screen.getByRole("button", { name: "Copy the call it asks about" });
    await user.click(copy);
    expect(writeText).toHaveBeenCalledWith("git push -u origin feature/ask-card-material-match");
    expect(copy).toHaveAccessibleName("Copied");
  });

  it("unfolds and selects a specific pending card by requestId when focusRequest is given, including late-mounting cards", async () => {
    const user = userEvent.setup();
    const onHandled = vi.fn();

    function Stack(props: {
      readonly includeThird?: boolean;
      readonly focusRequest?: {
        readonly requestId: string;
        readonly sequence: number;
        readonly onHandled?: () => void;
      };
    }) {
      return (
        <AskStack focusRequest={props.focusRequest}>
          <OctantApprovalCard
            label="First approval"
            requestId="req-1"
            summary="Allow first command?"
          />
          <OctantApprovalCard
            label="Second approval"
            requestId="req-2"
            summary="Allow second command?"
          />
          {props.includeThird === true ? (
            <OctantApprovalCard
              label="Third approval"
              requestId="req-3"
              summary="Allow third command?"
            />
          ) : null}
        </AskStack>
      );
    }

    const { rerender } = render(<Stack />);
    expect(screen.getByRole("group", { name: "First approval" })).toBeVisible();
    expect(screen.queryByRole("group", { name: "Second approval" })).toBeNull();

    // Fold the stack first, then focus req-2 directly.
    await user.click(screen.getByRole("button", { name: "Fold this request" }));
    expect(screen.getByRole("button", { name: /Waiting for you, 1 of 2$/ })).toBeVisible();

    rerender(<Stack focusRequest={{ requestId: "req-2", sequence: 1, onHandled }} />);
    const second = screen.getByRole("group", { name: "Second approval" });
    expect(second).toBeVisible();
    expect(second).toHaveTextContent("2 of 2 waiting on you");
    expect(second.contains(document.activeElement)).toBe(true);
    await Promise.resolve();
    expect(onHandled).toHaveBeenCalledTimes(1);

    // Focusing a card that mounts slightly later selects and focuses it as soon as it arrives.
    rerender(<Stack focusRequest={{ requestId: "req-3", sequence: 2, onHandled }} />);
    expect(screen.getByRole("group", { name: "Second approval" })).toBeVisible();
    rerender(<Stack includeThird focusRequest={{ requestId: "req-3", sequence: 2, onHandled }} />);
    const third = screen.getByRole("group", { name: "Third approval" });
    expect(third).toBeVisible();
    expect(third).toHaveTextContent("3 of 3 waiting on you");
    expect(third.contains(document.activeElement)).toBe(true);
    await Promise.resolve();
    expect(onHandled).toHaveBeenCalledTimes(2);
  });

  it("disambiguates multiple pending questions and approvals sharing the same childRunId", async () => {
    const childRunId = "30000000-0000-4000-8000-000000000077";

    function ChildStack(props: {
      readonly focusRequest?: {
        readonly requestId: string;
        readonly sequence: number;
      };
    }) {
      return (
        <AskStack focusRequest={props.focusRequest}>
          <OctantApprovalCard
            childRunId={childRunId}
            kind="question"
            label="First child question"
            requestId="child-q-1"
            requestKind="child-question"
            summary="Choose parser strictness"
          />
          <OctantApprovalCard
            childRunId={childRunId}
            kind="question"
            label="Second child question"
            requestId="child-q-2"
            requestKind="child-question"
            summary="Choose output format"
          />
          <OctantApprovalCard
            childRunId={childRunId}
            context={<AskWell label="The call it asks about" text="bun test" />}
            kind="permission"
            label="First child approval"
            requestId="child-a-1"
            requestKind="child-approval"
            summary="Run a shell command"
          />
          <OctantApprovalCard
            childRunId={childRunId}
            context={<AskWell label="The call it asks about" text="bun run build" />}
            kind="permission"
            label="Second child approval"
            requestId="child-a-2"
            requestKind="child-approval"
            summary="Run a shell command"
          />
        </AskStack>
      );
    }

    const { rerender } = render(<ChildStack />);
    expect(screen.getByRole("group", { name: "First child question" })).toBeVisible();

    // Direct underlying requestId selects the second question on the same childRunId.
    rerender(<ChildStack focusRequest={{ requestId: "child-q-2", sequence: 1 }} />);
    const secondQuestion = screen.getByRole("group", { name: "Second child question" });
    expect(secondQuestion).toBeVisible();
    expect(secondQuestion).toHaveTextContent("2 of 4 waiting on you");
    expect(secondQuestion.contains(document.activeElement)).toBe(true);

    // Composite key with detail ID or prompt disambiguates cleanly instead of matching card 1.
    rerender(
      <ChildStack
        focusRequest={{
          requestId: `child-question:code:thread-1:${childRunId}:Choose parser strictness`,
          sequence: 2,
        }}
      />,
    );
    expect(screen.getByRole("group", { name: "First child question" })).toBeVisible();

    rerender(
      <ChildStack
        focusRequest={{
          requestId: `child-question:code:thread-1:${childRunId}:Choose output format`,
          sequence: 3,
        }}
      />,
    );
    expect(screen.getByRole("group", { name: "Second child question" })).toBeVisible();

    // Unrecognized detail on the same childRunId must NOT fall back to the first card.
    rerender(
      <ChildStack
        focusRequest={{
          requestId: `child-question:code:thread-1:${childRunId}:Unknown third question`,
          sequence: 4,
        }}
      />,
    );
    expect(screen.getByRole("group", { name: "Second child question" })).toBeVisible();

    // Two approvals on the same childRunId also disambiguate by exact ID and approval line.
    rerender(
      <ChildStack
        focusRequest={{
          requestId: `child-approval:code:thread-1:${childRunId}:Run a shell command: bun run build`,
          sequence: 5,
        }}
      />,
    );
    const secondApproval = screen.getByRole("group", { name: "Second child approval" });
    expect(secondApproval).toBeVisible();
    expect(secondApproval).toHaveTextContent("4 of 4 waiting on you");
    expect(secondApproval.contains(document.activeElement)).toBe(true);
  });
});
