import { waitFor, within } from "@testing-library/react";
// Loaded up front: a test waits for the cards to be drawn, never for the module.
import "./ThreadBrowserCards";

/**
 * The thread's own Browser card once the cards' code has drawn it. The first
 * card a page draws is a plain one, which that code replaces a moment later, so
 * a press that spans the moment lands on a button that has left the page.
 */
export async function loadedBrowserCard(pane: HTMLElement = document.body): Promise<HTMLElement> {
  return waitFor(() => {
    const card = within(pane).getByRole("group", { name: "Browser preview" });
    const stack = card.closest<HTMLElement>(".thread-activity-pip-stack");
    // Only the loaded cards size the stack. Docked in Environment's column a
    // card has no stack around it, and only the loaded cards dock.
    if (stack?.style.getPropertyValue("--thread-activity-pip-width") === "") {
      throw new Error("The Browser card is still the plain one.");
    }
    return card;
  });
}
