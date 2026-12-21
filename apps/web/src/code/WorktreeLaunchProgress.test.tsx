import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import type { ProjectTerminalClient } from "@octant/client-runtime/project-terminal-client";
import { decodeProjectTerminalCommand, decodeProjectTerminalResult } from "@octant/contracts";
import { WorktreeLaunchProgress } from "./WorktreeLaunchProgress";
import { WorktreeLaunchContext, type WorktreeLaunch } from "./worktreeLaunchContext";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const clone = {
  state: "cloned",
  folders: ["node_modules", "ios/Pods", ".turbo", "apps/web/node_modules"],
  envFiles: [".env.local"],
  startedAt: "2026-11-23T09:59:59.800Z",
  completedAt: "2026-11-23T09:59:59.900Z",
};

function progressFixture(dependencyClone?: unknown) {
  const target = decodeProjectTerminalCommand({
    kind: "worktree-preparation",
    projectId: "90000000-0000-4000-8000-000000000001",
    thread: {
      threadId: "90000000-0000-4000-8000-000000000002",
      checkoutId: "90000000-0000-4000-8000-000000000003",
    },
    action: "inspect",
  });
  if (target.kind !== "worktree-preparation") throw new Error("Expected worktree preparation");
  const { kind: _kind, action: _action, ...binding } = target;
  let state: "running" | "cancelled" | "succeeded" = "running";
  const execute = vi.fn<ProjectTerminalClient["execute"]>(async (command) => {
    if (command.kind === "worktree-preparation" && command.action === "cancel") state = "cancelled";
    return decodeProjectTerminalResult({
      kind: "worktree-preparation",
      receiptId: "90000000-0000-4000-8000-000000000004",
      output: "",
      outputTruncated: false,
      ...(dependencyClone === undefined ? {} : { dependencyClone }),
      preparation: {
        recipe: {
          id: "90000000-0000-4000-8000-000000000005",
          name: "Prepare",
          command: "bun install",
          directory: ".",
        },
        state,
        startedAt: "2026-11-23T10:00:00.000Z",
        ...(state === "running" ? {} : { completedAt: "2026-11-23T10:00:00.850Z" }),
      },
    });
  });
  const onDetails = vi.fn();
  const launch: WorktreeLaunch = {
    threadId: binding.thread.threadId,
    composerId: "composer",
    projectId: binding.projectId,
    startFromOrigin: true,
    phase: "ready",
    sourceMs: 80,
    checkoutMs: 240,
    target: binding,
    turn: "starting",
  };
  const panel = (initial: WorktreeLaunch, detailsOpen = false) => (
    <WorktreeLaunchContext.Provider
      value={{
        client: { execute },
        launches: new Map([[launch.threadId, launch]]),
        detailsThreadId: detailsOpen ? initial.threadId : undefined,
        onDetails,
      }}
    >
      <WorktreeLaunchProgress launch={initial} />
    </WorktreeLaunchContext.Provider>
  );
  return { binding, execute, launch, onDetails, panel, finish: () => (state = "succeeded") };
}

it("shows dependency names and time between checkout and setup, deducting the time from checkout", async () => {
  const { panel, launch } = progressFixture({ ...clone, omitted: 2 });
  render(panel(launch));
  expect(await screen.findByText("Done · 100 ms")).toBeVisible();
  const stages = screen.getAllByRole("listitem");
  expect(stages[1]).toHaveTextContent("Check out filesDone · 140 ms");
  expect(stages[2]).toHaveTextContent("Clone dependenciesDone · 100 ms");
  expect(stages[2]).toHaveTextContent("node_modules, ios/Pods, .turbo +3 more");
  expect(stages[2]).toHaveTextContent(".env files: 1");
  expect(stages[2]).not.toHaveTextContent(".env.local");
  expect(stages[3]).toHaveTextContent("Run project setup");
});

it.each([
  ["turned-off", "Turned off for this Project"],
  ["not-macos", "Only on a Mac"],
  ["not-apfs", "Needs an APFS volume"],
  ["other-volume", "The worktree is on another volume than the Project folder"],
  ["nothing-to-clone", "Nothing to clone"],
])("explains why cloning was skipped for %s", async (reason, detail) => {
  const { panel, launch } = progressFixture({
    ...clone,
    state: "skipped",
    reason,
    folders: [],
    envFiles: [],
  });
  render(panel(launch));
  expect(await screen.findByText(detail)).toBeVisible();
  expect(screen.getByText("Skipped · 100 ms")).toBeVisible();
});

it("shows failure without stopping setup and keeps checkout time nonnegative", async () => {
  const { panel, launch } = progressFixture({
    ...clone,
    state: "failed",
    folders: [],
    envFiles: [],
  });
  render(panel({ ...launch, checkoutMs: 50 }));
  expect(await screen.findByText("Could not clone; setup continues without it")).toBeVisible();
  expect(screen.getByText("Failed · 100 ms")).toBeVisible();
  expect(screen.getByText("Done · 0 ms")).toBeVisible();
  expect(screen.getByRole("button", { name: "Cancel setup" })).toBeVisible();
});

it("shows a skipped stage without details when the host no longer has a clone result", async () => {
  const { panel, launch } = progressFixture();
  render(panel(launch));
  expect(await screen.findByText("Skipped")).toBeVisible();
  expect(screen.getByText("Done · 240 ms")).toBeVisible();
});

it("opens setup details and cancels the running recipe on this checkout", async () => {
  const user = userEvent.setup();
  const { binding, execute, launch, onDetails, panel } = progressFixture();
  render(panel(launch));
  const list = screen.getByRole("list", { name: "Worktree setup stages" });
  expect(within(list).getByText("Done · 80 ms")).toBeVisible();
  await user.click(await screen.findByRole("button", { name: "Setup details" }));
  expect(onDetails).toHaveBeenCalledExactlyOnceWith(binding);
  await user.click(await screen.findByRole("button", { name: "Cancel setup" }));
  expect(execute).toHaveBeenCalledWith({
    kind: "worktree-preparation",
    ...binding,
    action: "cancel",
  });
  expect(await within(list).findByText("Cancelled · 850 ms")).toBeVisible();
});

it("updates until a retry finishes after closing setup details on a refused start", async () => {
  vi.useFakeTimers();
  const { execute, finish, launch, panel } = progressFixture();
  const refused: WorktreeLaunch = { ...launch, blocked: true };
  const { rerender } = render(panel(refused, true));
  expect(execute).not.toHaveBeenCalled();

  await act(async () => rerender(panel(refused)));
  expect(screen.getByRole("button", { name: "Cancel setup" })).toBeVisible();
  expect(screen.getByText("Setting up worktree")).toBeVisible();
  finish();
  await act(async () => vi.advanceTimersByTimeAsync(1000));

  expect(screen.getByText("Done · 850 ms")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Cancel setup" })).not.toBeInTheDocument();
  expect(execute).toHaveBeenCalledTimes(2);
  await act(async () => vi.advanceTimersByTimeAsync(1000));
  expect(execute).toHaveBeenCalledTimes(2);
});
