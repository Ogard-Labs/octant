import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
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
      ["Deny", "outline"],
      ["Remember for this Project", "secondary"],
      ["Allow once", "solid"],
    ]);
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
});
