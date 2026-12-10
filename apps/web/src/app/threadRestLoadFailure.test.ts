import { expect, it, vi } from "vitest";
import { couldNotLoadNotice } from "../shell/windowNotice";
import { threadRestRowActions } from "./threadRestRowActions";

// The chunk that sends a change could not be fetched, as after a deploy.
vi.mock("./threadRestRun", () => {
  throw new Error("Failed to fetch dynamically imported module");
});

it("says a sidebar change could not load, in the window's notice stack", async () => {
  const setWindowNotice = vi.fn();
  const actions = threadRestRowActions({
    threadRestRow: () => ({ title: "Plan" }),
    setWindowNotice,
  } as never);
  actions.code.onCompleteThread?.("00000000-0000-4000-8000-0000000000c1");
  await vi.waitFor(() =>
    expect(setWindowNotice).toHaveBeenCalledWith(couldNotLoadNotice("this change to the thread")),
  );
});
