import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { PairedThreadBrowser } from "./PairedThreadBrowser";

afterEach(() => {
  vi.unstubAllGlobals();
});

it("keeps one local page across switches to the agent and closes it with the pane", async () => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  const user = userEvent.setup();
  const open = vi.fn(async (_id: string) => ({ kind: "opened" as const }));
  const update = vi.fn(async () => true);
  const { unmount } = render(
    <PairedThreadBrowser hostName="Studio" preview={{ port: 5173, open, update }}>
      <p>Host Browser</p>
    </PairedThreadBrowser>,
  );
  await user.click(await screen.findByRole("button", { name: "Reload preview" }));
  const id = open.mock.calls[0]?.[0];
  expect(update).toHaveBeenCalledWith(id, "reload");
  await user.click(screen.getByRole("tab", { name: "Agent · Studio" }));
  expect(screen.getByText("Host Browser")).toBeVisible();
  expect(update).toHaveBeenLastCalledWith(id, "hide");
  await user.click(screen.getByRole("tab", { name: /This computer/ }));
  expect(screen.queryByText("Host Browser")).toBeNull();
  expect(open).toHaveBeenCalledTimes(1);
  unmount();
  expect(update).toHaveBeenLastCalledWith(id, "close");
});

it("closes a granted page that arrives after leaving the thread", async () => {
  const result = Promise.withResolvers<{ kind: "opened" }>();
  const open = vi.fn((_id: string) => result.promise);
  const update = vi.fn(async () => true);
  const { unmount } = render(
    <PairedThreadBrowser hostName="Studio" preview={{ port: 5173, open, update }} />,
  );
  unmount();
  update.mockClear();
  result.resolve({ kind: "opened" });
  await waitFor(() => expect(update).toHaveBeenCalledWith(open.mock.calls[0]?.[0], "close"));
});
