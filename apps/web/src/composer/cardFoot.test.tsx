import { act, render, screen } from "@testing-library/react";
import { useRef, useState } from "react";
import { describe, expect, it } from "vitest";
import { CardFootProvider, InCardFoot, useCardFoot } from "./cardFoot";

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
      <section aria-label="Composer" ref={frame}>
        <CardFootProvider value={slots}>
          <InCardFoot slot="note">
            <NoteField />
          </InCardFoot>
          <InCardFoot slot="queue">
            <p>2 messages in queue</p>
          </InCardFoot>
        </CardFootProvider>
      </section>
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
