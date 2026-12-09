import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

const failing = vi.hoisted(() => ({ workers: true, playbooks: true }));

vi.mock("./CoordinatorWorkersSidePanel", () => ({
  default: () => {
    if (failing.workers) throw new Error("chunk unavailable");
    return <aside aria-label="Workers of Backlog" />;
  },
}));
vi.mock("./CoordinatorPlaybooksPanel", () => ({
  default: () => {
    if (failing.playbooks) throw new Error("chunk unavailable");
    return <div aria-label="Playbooks" role="dialog" />;
  },
}));

import {
  CoordinatorPlaybooksButton,
  CoordinatorWorkersPanelSlot,
  CoordinatorWorkersToggle,
} from "./CoordinatorWorkersPanel";

describe("a coordinator part that fails to load", () => {
  afterEach(() => vi.restoreAllMocks());

  it("says Workers could not load inside its slot, and Retry loads it", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const user = userEvent.setup();
    render(
      <>
        <CoordinatorWorkersToggle coordinatorThreadId="fails" needsYouCount={0} workerCount={1} />
        <CoordinatorWorkersPanelSlot
          coordinatorThreadId="fails"
          coordinatorTitle="Backlog"
          source={{ rows: [], onOpenWorker: vi.fn() }}
        />
      </>,
    );
    await user.click(screen.getByRole("button", { name: /Workers/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Workers could not load.");

    failing.workers = false;
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(
      await screen.findByRole("complementary", { name: "Workers of Backlog" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says Playbooks could not load beside its button, and Retry loads it", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const user = userEvent.setup();
    render(
      <CoordinatorPlaybooksButton
        coordinatorThreadId="c"
        serverUrl="http://127.0.0.1:1"
        windowCapability="cap"
      />,
    );
    await user.click(screen.getByRole("button", { name: "Playbooks" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Playbooks could not load.");
    expect(screen.getByRole("button", { name: "Playbooks" })).toBeVisible();

    failing.playbooks = false;
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("dialog", { name: "Playbooks" })).toBeInTheDocument();
  });
});
