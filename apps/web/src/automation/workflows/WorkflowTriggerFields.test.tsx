import { ScriptedWorkflowTriggerView } from "@octant/contracts/scripted-workflow-triggers";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Schema } from "effect";
import { expect, it, vi } from "vitest";
import { WorkflowTriggerFields } from "./WorkflowTriggerFields";
import type { WorkflowCommandOutcome } from "./workflowLoads";

const id = "1c7a4b63-6e1f-4d9f-8e6f-2a3b4c5d6e7f";
const sourceIdentity = "a".repeat(64);
function show(binding: unknown) {
  const view = Schema.decodeUnknownSync(ScriptedWorkflowTriggerView)({
    generation: 1,
    items: [],
    incomplete: false,
    bindings: [binding],
  });
  const onControl = vi.fn(async (): Promise<WorkflowCommandOutcome> => ({ status: "done" }));
  render(
    <WorkflowTriggerFields
      declaration={{}}
      view={view}
      value={[]}
      onChange={vi.fn()}
      onControl={onControl}
    />,
  );
  return { user: userEvent.setup(), onControl };
}

it("shows the pending count and requires confirmation before skipping events", async () => {
  const { user, onControl } = show({
    id,
    version: 3,
    lifecycle: "enabled",
    trigger: {
      kind: "integration-event",
      integrationId: "github",
      sourceId: "checks",
      filters: {},
      pollMinutes: 1,
    },
    eventSource: {
      phase: "held",
      reason: "busy-input",
      observationRevision: 2,
      sourceIdentity,
      pendingCount: 4,
    },
  });
  await user.click(screen.getByRole("button", { name: "Review event source" }));
  expect(screen.getByText(/skips 4 events that wait/)).toBeVisible();
  expect(onControl).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Skip the events that wait and turn on" }));
  expect(onControl).toHaveBeenCalledWith({
    kind: "repair-trigger-source",
    automationId: id,
    expectedVersion: 3,
    sourceIdentity,
    observationRevision: 2,
  });
});

const folder = {
  id,
  version: 3,
  lifecycle: "enabled",
  trigger: {
    kind: "file-arrival",
    directory: "Inbox",
    includeExtensions: ["txt"],
    excludeDirectories: [],
    settleSeconds: 2,
    automaticStartLimit: 8,
  },
};
const fileSource = {
  phase: "needs-rearm",
  reason: "definition-changed",
  observationRevision: 2,
  remainingStarts: 7,
  coverageGap: false,
  sourceIdentity,
  reviewDigest: "b".repeat(64),
  heldFiles: Array.from({ length: 32 }, (_, index) => String(index) + ".txt"),
};
const heldSource = { ...fileSource, phase: "held", reason: "input-changed-while-running" };
it("shows how many files the batch review leaves out", async () => {
  const { user } = show({ ...folder, fileSource: heldSource, omittedHeldFiles: 7 });
  await user.click(screen.getByRole("button", { name: "Review and turn on again" }));
  expect(screen.getByText(/7 more files/)).toBeVisible();
});
it.each([
  ["watching", undefined],
  ["needs-rearm", "definition-changed"],
])("offers no review the host would refuse, while the folder is %s", (phase, reason) => {
  show({ ...folder, fileSource: { ...fileSource, phase, reason, heldFiles: [] } });
  expect(screen.queryByRole("button", { name: "Review and turn on again" })).toBeNull();
});
it("offers a folder repair before allowing another batch review", async () => {
  const { user, onControl } = show({
    ...folder,
    fileSource: { ...fileSource, reason: "source-changed" },
  });
  expect(screen.queryByRole("button", { name: "Review and turn on again" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Repair folder" }));
  expect(onControl).toHaveBeenCalledWith({
    kind: "repair-trigger-source",
    automationId: id,
    expectedVersion: 3,
    sourceIdentity,
    observationRevision: 2,
  });
});
