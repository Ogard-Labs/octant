import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useHeldBoardPlacement } from "./useHeldBoardPlacement";

interface Card {
  readonly threadId: string;
  readonly line: string;
}
interface Column {
  readonly key: string;
  readonly cards: ReadonlyArray<Card>;
}

function Board(props: {
  readonly columns: ReadonlyArray<Column>;
  readonly listClass?: string;
  readonly settledHere?: ReadonlySet<string>;
}) {
  const held = useHeldBoardPlacement<Card, Column>(props.columns, props.settledHere);
  return (
    <div data-testid="board" {...held.pointerHandlers}>
      {held.columns.map((column) => (
        <ul
          aria-label={column.key}
          className={props.listClass ?? "board-col-body"}
          key={column.key}
        >
          {column.cards.map((card) => (
            <li key={card.threadId}>{`${card.threadId}: ${card.line}`}</li>
          ))}
        </ul>
      ))}
    </div>
  );
}

function listed(column: string): string[] {
  return Array.from(screen.getByRole("list", { name: column }).querySelectorAll("li")).map(
    (item) => item.textContent ?? "",
  );
}

const waiting = (...cards: Card[]): Column => ({ key: "waiting", cards });
const progress = (...cards: Card[]): Column => ({ key: "in-progress", cards });
const card = (threadId: string, line = "asking"): Card => ({ threadId, line });

describe("useHeldBoardPlacement", () => {
  it("keeps each card in its slot while the pointer is on the board and shows its newest content", () => {
    const { rerender } = render(<Board columns={[waiting(card("a"), card("b")), progress()]} />);
    fireEvent.pointerEnter(screen.getByTestId("board"), { pointerType: "mouse" });

    rerender(<Board columns={[waiting(card("b")), progress(card("a", "working"))]} />);

    expect(listed("waiting")).toEqual(["a: working", "b: asking"]);
    expect(listed("in-progress")).toEqual([]);
  });

  it("applies the host's placement once the pointer leaves", () => {
    const { rerender } = render(<Board columns={[waiting(card("a"), card("b")), progress()]} />);
    fireEvent.pointerEnter(screen.getByTestId("board"), { pointerType: "mouse" });
    rerender(<Board columns={[waiting(card("b")), progress(card("a", "working"))]} />);

    fireEvent.pointerLeave(screen.getByTestId("board"), { pointerType: "mouse" });

    expect(listed("waiting")).toEqual(["b: asking"]);
    expect(listed("in-progress")).toEqual(["a: working"]);
  });

  it("keeps a card the host no longer lists until the pointer leaves", () => {
    const { rerender } = render(<Board columns={[waiting(card("a"), card("b"))]} />);
    fireEvent.pointerEnter(screen.getByTestId("board"), { pointerType: "mouse" });

    rerender(<Board columns={[waiting(card("b"))]} />);
    expect(listed("waiting")).toEqual(["a: asking", "b: asking"]);

    fireEvent.pointerLeave(screen.getByTestId("board"), { pointerType: "mouse" });
    expect(listed("waiting")).toEqual(["b: asking"]);
  });

  it("lets a card settled on the board go once the host stops listing it, and back on its Undo", () => {
    const both = [waiting(card("a"), card("b"), card("c"))];
    const { rerender } = render(<Board columns={both} />);
    fireEvent.pointerEnter(screen.getByTestId("board"), { pointerType: "mouse" });
    const settledHere = new Set(["b"]);

    rerender(<Board columns={both} settledHere={settledHere} />);
    expect(listed("waiting")).toEqual(["a: asking", "b: asking", "c: asking"]);
    rerender(<Board columns={[waiting(card("c"), card("a"))]} settledHere={settledHere} />);
    expect(listed("waiting")).toEqual(["a: asking", "c: asking"]);
    rerender(<Board columns={both} settledHere={settledHere} />);
    expect(listed("waiting")).toEqual(["a: asking", "b: asking", "c: asking"]);
  });

  it.each([
    ["a lane", "board-col-body"],
    ["a narrow board's stacked cards", "code-board__list-cards"],
    ["the List layout", "issuelist"],
  ])("keeps each card of %s at least as tall as it was while pointed at", (_name, listClass) => {
    // jsdom lays nothing out, so give every slot the height a real card had.
    const height = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight");
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
      configurable: true,
      get: () => 120,
    });
    try {
      render(<Board columns={[waiting(card("a"), card("b"))]} listClass={listClass} />);
      const slots = () =>
        Array.from(screen.getByRole("list", { name: "waiting" }).querySelectorAll("li"));

      fireEvent.pointerEnter(screen.getByTestId("board"), { pointerType: "mouse" });
      expect(slots().map((slot) => slot.style.minHeight)).toEqual(["120px", "120px"]);

      fireEvent.pointerLeave(screen.getByTestId("board"), { pointerType: "mouse" });
      expect(slots().map((slot) => slot.style.minHeight)).toEqual(["", ""]);
    } finally {
      if (height !== undefined)
        Object.defineProperty(HTMLElement.prototype, "offsetHeight", height);
    }
  });

  it("adds a newly listed card to the end of its column without moving the others", () => {
    const { rerender } = render(<Board columns={[waiting(card("a"), card("b"))]} />);
    fireEvent.pointerEnter(screen.getByTestId("board"), { pointerType: "mouse" });

    rerender(<Board columns={[waiting(card("c"), card("b"), card("a"))]} />);

    expect(listed("waiting")).toEqual(["a: asking", "b: asking", "c: asking"]);
  });

  it("holds nothing for touch, which has no hover", () => {
    const { rerender } = render(<Board columns={[waiting(card("a"), card("b"))]} />);
    fireEvent.pointerEnter(screen.getByTestId("board"), { pointerType: "touch" });

    rerender(<Board columns={[waiting(card("b"))]} />);

    expect(listed("waiting")).toEqual(["b: asking"]);
  });

  it("follows the host when nothing is pointed at", () => {
    const { rerender } = render(<Board columns={[waiting(card("a"), card("b"))]} />);

    rerender(<Board columns={[waiting(card("b"), card("a"))]} />);

    expect(listed("waiting")).toEqual(["b: asking", "a: asking"]);
  });
});
