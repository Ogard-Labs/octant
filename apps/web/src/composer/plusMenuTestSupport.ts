import { fireEvent, screen, waitFor } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";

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
 * list the row opens.
 */
export async function chooseFromPlus(user: UserEvent, row: string, choice?: string): Promise<void> {
  await user.click(await plus());
  const item = await screen.findByRole("menuitem", { name: row });
  // The page behind an open menu takes no pointer, which jsdom also reads into
  // the menu's own popups, so the rows are pressed directly.
  fireEvent.click(item);
  if (choice === undefined) return;
  fireEvent.click(await screen.findByRole("menuitemradio", { name: choice }));
}

/** What the composer's plus menu offers, read by opening it and closing it again. */
export async function plusMenuRows(user: UserEvent): Promise<ReadonlyArray<string>> {
  await user.click(await plus());
  const rows = await screen.findAllByRole("menuitem");
  const names = rows.map((row) => row.textContent ?? "");
  await user.keyboard("{Escape}");
  return names;
}
