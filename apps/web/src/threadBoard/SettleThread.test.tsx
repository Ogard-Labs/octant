import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { SettleThread, type SettleThreadCommand } from "./SettleThread";

/** A page's list, which leaves out what the host took, as a read of it would. */
function List(props: {
  readonly titles: ReadonlyArray<string>;
  readonly settle: (title: string) => SettleThreadCommand | undefined;
  readonly onOpen?: (title: string) => void;
}) {
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  const listed = props.titles.filter((title) => !gone.has(title));
  return (
    <section className="surface">
      <h1>Board</h1>
      {listed.length === 0 ? null : (
        <section>
          <h2>Finished</h2>
          <ul>
            {listed.map((title) => (
              <li key={title}>
                <SettleThread
                  onListChanged={() =>
                    setGone((current) => {
                      const next = new Set(current);
                      if (!next.delete(title)) next.add(title);
                      return next;
                    })
                  }
                  onOpenThread={() => props.onOpen?.(title)}
                  onSettle={props.settle(title)}
                  title={title}
                >
                  {(settle) => (
                    <div data-testid={title}>
                      <button type="button">{title}</button>
                      {settle}
                    </div>
                  )}
                </SettleThread>
              </li>
            ))}
          </ul>
        </section>
      )}
    </section>
  );
}

const settleOf = (title: string) => screen.getByRole("button", { name: `Settle: ${title}` });
const accept: SettleThreadCommand = async () => true;

describe("SettleThread", () => {
  it("moves the focus to the next row, then the one before, then the page's title", async () => {
    const user = userEvent.setup();
    render(<List settle={() => accept} titles={["One", "Two", "Three"]} />);

    settleOf("Two").focus();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(screen.getByRole("button", { name: "Three" })).toHaveFocus());
    await user.click(settleOf("Three"));
    await waitFor(() => expect(screen.getByRole("button", { name: "One" })).toHaveFocus());
    await user.click(settleOf("One"));
    // The list's heading left with its last row.
    await waitFor(() => expect(screen.getByRole("heading", { name: "Board" })).toHaveFocus());
    expect(screen.queryByRole("heading", { name: "Finished" })).toBeNull();
  });

  it("leaves the focus where the person has put it meanwhile", async () => {
    let answer: (accepted: boolean) => void = () => undefined;
    render(
      <List
        settle={() => () => new Promise<boolean>((resolve) => (answer = resolve))}
        titles={["One", "Two", "Three"]}
      />,
    );
    await userEvent.click(settleOf("One"));
    screen.getByRole("button", { name: "Three" }).focus();
    await act(async () => answer(true));
    expect(screen.queryByTestId("One")).toBeNull();
    expect(screen.getByRole("button", { name: "Three" })).toHaveFocus();
  });

  it("sends once while the host answers, and keeps its row, focus and place when refused", async () => {
    let answer: (accepted: boolean) => void = () => undefined;
    const send = vi.fn(() => new Promise<boolean>((resolve) => (answer = resolve)));
    render(<List settle={() => send} titles={["One", "Two"]} />);
    await userEvent.click(settleOf("One"));
    await userEvent.click(settleOf("One"));
    expect(send).toHaveBeenCalledOnce();
    expect(settleOf("One")).toHaveAttribute("aria-busy", "true");

    await act(async () => answer(false));
    expect(settleOf("One")).toHaveFocus();
    expect(settleOf("One")).toHaveAttribute("aria-busy", "false");
    await userEvent.click(settleOf("One"));
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("takes a double click as one, so the row that moves up under the pointer stays", async () => {
    const send = vi.fn(accept);
    render(<List settle={() => send} titles={["One", "Two"]} />);
    fireEvent.click(settleOf("One"), { detail: 1 });
    await waitFor(() => expect(screen.queryByTestId("One")).toBeNull());
    // The second click of the pair lands on the row that took its place.
    fireEvent.click(settleOf("Two"), { detail: 2 });
    expect(settleOf("Two")).toHaveAttribute("aria-busy", "false");
    expect(send).toHaveBeenCalledOnce();
  });

  it("keeps the focus in the row when its Settle goes: refused, the thread turns out to run", async () => {
    let answer: (accepted: boolean) => void = () => undefined;
    const send = () => new Promise<boolean>((resolve) => (answer = resolve));
    const titles = ["One", "Two"];
    const { rerender } = render(<List settle={() => send} titles={titles} />);
    await userEvent.click(settleOf("One"));
    await act(async () => answer(false));
    expect(settleOf("One")).toHaveFocus();
    // The window reads the thread again, and its sidebar row offers no Settle.
    rerender(<List settle={(title) => (title === "One" ? undefined : send)} titles={titles} />);
    expect(screen.queryByRole("button", { name: "Settle: One" })).toBeNull();
    await waitFor(() => expect(screen.getByRole("button", { name: "One" })).toHaveFocus());
  });

  it("moves the focus on when a row leaves the list while its Settle holds it, unpressed", async () => {
    const { rerender } = render(<List settle={() => accept} titles={["One", "Two"]} />);
    settleOf("One").focus();
    rerender(<List settle={() => accept} titles={["Two"]} />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Two" })).toHaveFocus());
  });

  it("asks for the list again when Undo brings the thread back", async () => {
    const undo: Array<() => void> = [];
    render(
      <List
        settle={() => async (onUndone) => {
          undo.push(onUndone);
          return true;
        }}
        titles={["One", "Two"]}
      />,
    );
    await userEvent.click(settleOf("One"));
    await waitFor(() => expect(screen.queryByTestId("One")).toBeNull());
    act(() => undo[0]?.());
    expect(settleOf("One")).toHaveAttribute("aria-busy", "false");
  });

  it("offers the same in the row's menu, and nothing at all where the sidebar offers none", async () => {
    const onOpen = vi.fn();
    render(
      <List
        onOpen={onOpen}
        settle={(title) => (title === "One" ? accept : undefined)}
        titles={["One", "Two"]}
      />,
    );
    expect(screen.queryByRole("button", { name: "Settle: Two" })).toBeNull();
    fireEvent.contextMenu(screen.getByTestId("Two"));
    expect(screen.queryByRole("menu")).toBeNull();

    fireEvent.contextMenu(screen.getByTestId("One"));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Open thread" }));
    expect(onOpen).toHaveBeenCalledExactlyOnceWith("One");
    fireEvent.contextMenu(screen.getByTestId("One"));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Settle" }));
    await waitFor(() => expect(screen.queryByTestId("One")).toBeNull());
    await waitFor(() => expect(screen.getByRole("button", { name: "Two" })).toHaveFocus());
  });
});
