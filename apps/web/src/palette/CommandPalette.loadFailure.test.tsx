import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { couldNotLoadNotice, WindowNoticeContext } from "../shell/windowNotice";
import { CommandPalette } from "./CommandPalette";
import { OctantCommandProvider } from "./CommandRegistry";

vi.mock("./CommandPaletteDialog", () => {
  throw new Error("chunk failed");
});

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  Object.defineProperty(window.navigator, "platform", { value: "MacIntel", configurable: true });
});
afterEach(() => Reflect.deleteProperty(window.navigator, "platform"));

it("says each time it could not load, and gives the keys back to the field behind", async () => {
  const user = userEvent.setup();
  const say = vi.fn();
  render(
    <WindowNoticeContext.Provider value={say}>
      <OctantCommandProvider
        commands={[
          {
            id: "destination:home",
            title: "Home",
            group: "Go to",
            action: { kind: "run", run: vi.fn() },
          },
        ]}
      >
        <input aria-label="Message" />
        <CommandPalette />
      </OctantCommandProvider>
    </WindowNoticeContext.Provider>,
  );
  const field = screen.getByRole("textbox", { name: "Message" });
  field.focus();

  await user.keyboard("{Meta>}k{/Meta}");
  await vi.waitFor(() =>
    expect(say).toHaveBeenCalledExactlyOnceWith(couldNotLoadNotice("the command palette")),
  );
  await user.keyboard("still typing");
  expect(field).toHaveValue("still typing");

  await user.keyboard("{Meta>}k{/Meta}");
  await vi.waitFor(() => expect(say).toHaveBeenCalledTimes(2));
});
