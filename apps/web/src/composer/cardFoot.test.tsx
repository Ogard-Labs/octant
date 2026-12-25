import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRef, useState, type RefObject } from "react";
import { describe, expect, it } from "vitest";
import { AskStack, OctantApprovalCard } from "../ui/base/OctantApprovalCard";
import { CardFootProvider, InCardFoot, useCardFoot, type CardFootSlots } from "./cardFoot";

function Foot(props: { readonly card: boolean; readonly hidden?: boolean }) {
  const frame = useRef<HTMLElement>(null);
  const slots = useCardFoot(frame, true);
  return (
    <div>
      <div className="ask-stack">
        {props.card ? (
          <section aria-label="Permission" className="ask-card" hidden={props.hidden}>
            <button type="button">Allow once</button>
          </section>
        ) : null}
      </div>
      <Composer frame={frame} slots={slots} />
    </div>
  );
}

function Composer(props: {
  readonly frame: RefObject<HTMLElement | null>;
  readonly slots: CardFootSlots | undefined;
}) {
  return (
    <section aria-label="Composer" ref={props.frame}>
      <CardFootProvider value={props.slots}>
        <InCardFoot slot="note">
          <NoteField />
        </InCardFoot>
        <InCardFoot slot="queue">
          <p>2 messages in queue</p>
        </InCardFoot>
      </CardFootProvider>
    </section>
  );
}

/** The same foot under the stack the threads use, whose card the person can fold. */
function FoldableFoot() {
  const frame = useRef<HTMLElement>(null);
  const slots = useCardFoot(frame, true);
  return (
    <div>
      <AskStack>
        <OctantApprovalCard label="Permission" summary="Run the tests?" />
      </AskStack>
      <Composer frame={frame} slots={slots} />
    </div>
  );
}

function NoteField() {
  const [text, setText] = useState("");
  return (
    <input aria-label="Note for the agent" onChange={(e) => setText(e.target.value)} value={text} />
  );
}

describe("the rows a composer lends to the card that waits", () => {
  it("draws the note field and the queue line as the shown card's last rows, after its answers", () => {
    render(<Foot card />);
    const card = screen.getByRole("region", { name: "Permission" });
    const text = card.textContent ?? "";
    expect(card).toContainElement(screen.getByRole("textbox", { name: "Note for the agent" }));
    expect(text.indexOf("Allow once")).toBeLessThan(text.indexOf("2 messages in queue"));
    expect(screen.getByRole("region", { name: "Composer" })).not.toHaveTextContent(
      "2 messages in queue",
    );
  });

  it("keeps them in the composer while no card is shown", () => {
    const { rerender } = render(<Foot card={false} />);
    const composer = screen.getByRole("region", { name: "Composer" });
    expect(composer).toHaveTextContent("2 messages in queue");
    rerender(<Foot card hidden />);
    expect(composer).toHaveTextContent("2 messages in queue");
  });

  it("folds the note away with the request, keeping its words, and gives the queue back to the composer", async () => {
    const user = userEvent.setup();
    render(<FoldableFoot />);
    const composer = screen.getByRole("region", { name: "Composer" });
    const card = () => screen.getByRole("group", { name: "Permission" });
    const note = () => screen.queryByRole("textbox", { name: "Note for the agent" });
    await waitFor(() => expect(card()).toContainElement(note()));
    await user.type(note()!, "Skip the slow ones");
    await user.click(screen.getByRole("button", { name: "Fold this request" }));
    await waitFor(() => expect(composer).toHaveTextContent("2 messages in queue"));
    // One line is left of the request: nothing to write in, for the eye or the keyboard.
    expect(note()).toBeNull();
    expect(screen.getByLabelText("Note for the agent")).not.toBeVisible();
    await user.click(screen.getByRole("button", { name: /Waiting for you/ }));
    await waitFor(() => expect(card()).toHaveTextContent("2 messages in queue"));
    expect(card()).toContainElement(note());
    expect(note()).toHaveValue("Skip the slow ones");
  });

  it("brings them back to the composer when the card is answered", async () => {
    const { rerender } = render(<Foot card />);
    rerender(<Foot card={false} />);
    // The stack's observer reads the change after the commit.
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByRole("region", { name: "Composer" })).toHaveTextContent(
      "2 messages in queue",
    );
  });
});
