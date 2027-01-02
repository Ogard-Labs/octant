import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRef, useState, type RefObject } from "react";
import { describe, expect, it } from "vitest";
import { AskStack, OctantApprovalCard } from "../ui/base/OctantApprovalCard";
import { CardFootProvider, InCardFoot, useCardFoot } from "./cardFoot";

function Foot(props: { readonly card: boolean; readonly hidden?: boolean }) {
  const frame = useRef<HTMLElement>(null);
  const foot = useCardFoot(frame, true);
  return (
    <div>
      <div className="ask-stack">
        {props.card ? (
          <section aria-label="Permission" className="ask-card" hidden={props.hidden}>
            <button type="button">Allow once</button>
          </section>
        ) : null}
      </div>
      <Composer foot={foot} frame={frame} />
    </div>
  );
}

function Composer(props: {
  readonly frame: RefObject<HTMLElement | null>;
  readonly foot: HTMLElement | undefined;
}) {
  return (
    <section aria-label="Composer" ref={props.frame}>
      <CardFootProvider value={props.foot}>
        <InCardFoot>
          <NoteField />
        </InCardFoot>
        <p>2 queued</p>
      </CardFootProvider>
    </section>
  );
}

/** The same foot under the stack the threads use, whose card the person can fold. */
function FoldableFoot() {
  const frame = useRef<HTMLElement>(null);
  const foot = useCardFoot(frame, true);
  return (
    <div>
      <AskStack>
        <OctantApprovalCard label="Permission" summary="Run the tests?" />
      </AskStack>
      <Composer foot={foot} frame={frame} />
    </div>
  );
}

function NoteField() {
  const [text, setText] = useState("");
  return (
    <input aria-label="Note for the agent" onChange={(e) => setText(e.target.value)} value={text} />
  );
}

describe("the row a composer lends to the card that waits", () => {
  const composer = () => screen.getByRole("region", { name: "Composer" });
  const note = () => screen.queryByRole("textbox", { name: "Note for the agent" });

  it("draws the note field as the shown card's last row, after its answers, and leaves the rest in the composer", () => {
    render(<Foot card />);
    const card = screen.getByRole("region", { name: "Permission" });
    expect(card).toContainElement(note());
    expect(
      screen.getByRole("button", { name: "Allow once" }).compareDocumentPosition(note()!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(composer()).not.toContainElement(note());
    expect(composer()).toHaveTextContent("2 queued");
  });

  it("keeps the field in the composer while no card is shown", () => {
    const { rerender } = render(<Foot card={false} />);
    expect(composer()).toContainElement(note());
    rerender(<Foot card hidden />);
    expect(composer()).toContainElement(note());
  });

  it("folds the note away with the request, keeping its words", async () => {
    const user = userEvent.setup();
    render(<FoldableFoot />);
    const card = () => screen.getByRole("group", { name: "Permission" });
    await waitFor(() => expect(card()).toContainElement(note()));
    await user.type(note()!, "Skip the slow ones");
    await user.click(screen.getByRole("button", { name: "Fold this request" }));
    // One line is left of the request: nothing to write in, for the eye or the keyboard.
    await waitFor(() => expect(note()).toBeNull());
    expect(screen.getByLabelText("Note for the agent")).not.toBeVisible();
    await user.click(screen.getByRole("button", { name: /Waiting for you/ }));
    await waitFor(() => expect(card()).toContainElement(note()));
    expect(note()).toHaveValue("Skip the slow ones");
  });

  it("brings the field back to the composer when the card is answered", async () => {
    const { rerender } = render(<Foot card />);
    rerender(<Foot card={false} />);
    // The stack's observer reads the change after the commit.
    await act(async () => {
      await Promise.resolve();
    });
    expect(composer()).toContainElement(note());
  });
});
