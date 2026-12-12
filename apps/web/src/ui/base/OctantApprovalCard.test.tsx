import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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

  it("says which of several waiting cards it is, in the order they stand, whichever component drew them", async () => {
    function Stack() {
      const [later, setLater] = useState(false);
      return (
        <>
          <button onClick={() => setLater(true)} type="button">
            Ask again
          </button>
          <AskStack>
            {later ? <Card label="Asked first" /> : null}
            <section>
              <Card label="Asked by a tool" />
            </section>
            <Card label="Asked last" />
          </AskStack>
        </>
      );
    }
    render(<Stack />);
    const place = (name: string) =>
      within(screen.getByRole("group", { name })).queryByText(/^\d+ of \d+$/)?.textContent;
    await waitFor(() => expect(place("Asked by a tool")).toBe("1 of 2"));
    expect(place("Asked last")).toBe("2 of 2");
    // Spoken as a count of what waits, never as "Question 1 of 2", the words a
    // question set uses for its own progress.
    expect(
      within(screen.getByRole("group", { name: "Asked last" })).getByText(/waiting on you$/),
    ).toHaveTextContent(", 2 of 2 waiting on you");
    // A card that mounts after the others but stands above them takes its
    // place by where it stands, not by when it came.
    screen.getByRole("button", { name: "Ask again" }).click();
    await waitFor(() => expect(place("Asked first")).toBe("1 of 3"));
    expect(place("Asked by a tool")).toBe("2 of 3");
    expect(place("Asked last")).toBe("3 of 3");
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
    expect(copy).toHaveTextContent("Copy");
    await user.click(copy);
    expect(writeText).toHaveBeenCalledWith("git push -u origin feature/ask-card-material-match");
    expect(copy).toHaveTextContent("Copied");
  });
});
