import { ScriptedWorkflowTriggerView } from "@octant/contracts/scripted-workflow-triggers";
import { render, screen, within } from "@testing-library/react";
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
  await user.click(screen.getByRole("button", { name: "Turn on and skip the events that wait" }));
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

const watched = {
  targetThreadId: "5abe8fa7-a253-40d3-82a3-6e7f80910203",
  targetProjectId: "6bcf90b8-b364-41e4-93b4-7f8091020304",
  targetMode: "code",
  condition: "turn-finished",
  armedAt: "2026-08-17T09:00:00.000Z",
  expiresAt: "2026-08-24T09:00:00.000Z",
};
/** The choices beside the sentence that says where a trigger stands. */
function choicesBeside(words: string | RegExp) {
  const said = screen.getByText(words);
  expect(said).toBeVisible();
  const row = within(said.parentElement ?? said);
  return row.queryAllByRole("button").map((button) => button.textContent);
}
it.each([
  ["held", "Held for your review", ["Review event source"]],
  ["needs-rearm", "Stopped until you turn it on again", ["Review event source"]],
  ["arming", "Noting what is there", []],
])("says where an event source stands in words, while it is %s", (phase, words, choices) => {
  show({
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
    eventSource: { phase, observationRevision: 2, sourceIdentity, pendingCount: 0 },
  });
  expect(choicesBeside(words)).toEqual(choices);
});
it.each([
  [{ ...fileSource, phase: "held", remainingStarts: 1 }, "Input held for review · 1 run left"],
  [{ ...fileSource, reason: "source-changed" }, "Folder changed · 7 runs left"],
  [{ ...fileSource, phase: "arming", reason: undefined }, "Noting what is there · 7 runs left"],
])("says where a folder stands in words", (source, words) => {
  show({ ...folder, fileSource: source });
  expect(screen.getByText(words)).toBeVisible();
});
it.each([
  ["armed", /^Waiting for thread 5abe8fa7/, ["Cancel wait"]],
  ["missed", /Choose Run now or Cancel wait\.$/, ["Cancel wait", "Run now", "Wait again"]],
  ["expired", /^Expired: thread 5abe8fa7/, ["Wait again"]],
])("says where a wait on another thread stands in words, once %s", (state, words, choices) => {
  show({
    id,
    version: 3,
    lifecycle: "enabled",
    trigger: { kind: "thread-finished", ...watched },
    finishWait: {
      waitId: "7cd0a1c9-c475-42f5-84c5-809102030405",
      ...watched,
      updatedAt: "2026-08-17T18:00:00.000Z",
      state,
    },
  });
  expect(choicesBeside(words)).toEqual(choices);
});

it("adds a webhook trigger only once its conditions are finished", async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  const client = {
    eventSources: async () => [
      {
        integrationId: "octant.webhooks",
        sourceId: "endpoint",
        label: "Webhook",
        fields: [
          { id: "endpoint", label: "Endpoint", required: true },
          { id: "when-1", label: "Condition 1", required: false },
        ],
      },
    ],
  };
  render(
    <WorkflowTriggerFields
      client={client}
      declaration={{}}
      onChange={onChange}
      value={[]}
      view={undefined}
    />,
  );
  await user.click(screen.getByRole("button", { name: "Add trigger" }));
  await user.click(screen.getByLabelText("Schedule"));
  await user.click(
    await screen.findByRole("option", { name: "When an integration event arrives" }),
  );
  await user.click(screen.getByLabelText("Event source"));
  await user.click(await screen.findByRole("option", { name: "Webhook" }));
  await user.type(screen.getByLabelText("Endpoint"), "endpoint-id");
  await user.click(screen.getByRole("button", { name: "Add condition" }));
  await user.type(screen.getByLabelText("Condition 1 field"), "body.action");
  await user.click(screen.getByRole("button", { name: "Add to review" }));
  expect(onChange).not.toHaveBeenCalled();
  expect(screen.getByLabelText("Condition 1 value")).toHaveFocus();
  expect(screen.getByRole("alert")).toHaveTextContent("Enter a value, or choose “is present”.");
  await user.type(screen.getByLabelText("Condition 1 value"), "opened");
  await user.click(screen.getByRole("button", { name: "Add to review" }));
  expect(onChange).toHaveBeenCalledWith([
    expect.objectContaining({
      trigger: expect.objectContaining({
        filters: { endpoint: "endpoint-id", "when-1": "body.action is opened" },
      }),
    }),
  ]);
});
