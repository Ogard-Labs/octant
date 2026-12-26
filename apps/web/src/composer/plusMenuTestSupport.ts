import { fireEvent, screen, waitFor } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";
import { expect } from "vitest";

const PLUS = /^(Add attachment( or thread action)?|Thread actions|Draft actions)$/;

/** The composer's plus. A thread's row in the sidebar has Thread actions of its own. */
function plus(): Promise<HTMLElement> {
  return waitFor(() => {
    const [button, ...others] = screen
      .getAllByRole("button", { name: PLUS })
      .filter((found) => found.closest(".composer-field__attach") !== null);
    if (button === undefined) throw new Error("No composer offers a plus menu.");
    if (others.length > 0) throw new Error("Several composers offer a plus menu.");
    return button;
  });
}

/**
 * Chooses a row of the composer's plus menu, and with `choice` one entry of the
 * list the row opens. A row of the draft's own is found behind Draft.
 */
export async function chooseFromPlus(user: UserEvent, row: string, choice?: string): Promise<void> {
  await user.click(await plus());
  await screen.findAllByRole("menuitem");
  // The page behind an open menu takes no pointer, which jsdom also reads into
  // the menu's own popups, so the rows are pressed directly.
  if (screen.queryByRole("menuitem", { name: row }) === null) {
    fireEvent.click(screen.getByRole("menuitem", { name: "Draft" }));
  }
  fireEvent.click(await screen.findByRole("menuitem", { name: row }));
  if (choice === undefined) return;
  fireEvent.click(await screen.findByRole("menuitemradio", { name: choice }));
}

/**
 * What the composer's plus menu offers, the draft's rows included, read by
 * opening it and closing it again.
 */
export async function plusMenuRows(user: UserEvent): Promise<ReadonlyArray<string>> {
  await user.click(await plus());
  await screen.findAllByRole("menuitem");
  const draft = screen.queryByRole("menuitem", { name: "Draft" });
  if (draft !== null) {
    fireEvent.click(draft);
    await waitFor(() => expect(screen.getAllByRole("menu")).toHaveLength(2));
  }
  const names = screen.getAllByRole("menuitem").map((row) => row.textContent ?? "");
  await user.keyboard("{Escape}");
  return names;
}
