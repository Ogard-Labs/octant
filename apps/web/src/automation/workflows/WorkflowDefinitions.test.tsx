import type { ScriptedWorkflowRouteDefinitionsAnswer } from "@octant/contracts/scripted-workflow-routes";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { WorkflowDefinitions, type WorkflowDefinitionsProps } from "./WorkflowDefinitions";
import { WorkflowStartDialog } from "./WorkflowStartDialog";
import type { WorkflowCommandOutcome } from "./workflowLoads";
import {
  WORKFLOW_FIXTURE_NOW,
  workflowDefinitionsPageFixture,
  workflowRunSummaryFixture,
} from "./workflowTestFixtures";

function baseItems() {
  const page = workflowDefinitionsPageFixture();
  return page.status === "page" ? page.items : [];
}

const done = (): Promise<WorkflowCommandOutcome> => Promise.resolve({ status: "done" });

function renderDefinitions(
  answer: ScriptedWorkflowRouteDefinitionsAnswer = workflowDefinitionsPageFixture(),
  overrides: Partial<WorkflowDefinitionsProps> = {},
) {
  const props = {
    answer,
    now: Date.parse(WORKFLOW_FIXTURE_NOW),
    recentRuns: { items: [] },
    hasMore: false,
    onLoadMore: vi.fn(),
    onReview: vi.fn(),
    onStart: vi.fn(),
    onDisable: vi.fn(done),
    ...overrides,
  };
  render(<WorkflowDefinitions {...props} />);
  return props;
}

async function chooseMore(user: UserEvent, name: string, action: string): Promise<void> {
  await user.click(screen.getByRole("button", { name: `More actions for ${name}` }));
  await user.click(await screen.findByRole("menuitem", { name: action }));
}

describe("the workflow definitions list", () => {
  it("lists each file as Needs review, Enabled, Changed since review, Disabled or Invalid", () => {
    renderDefinitions({
      status: "page",
      items: [
        ...baseItems(),
        {
          name: "paused-one",
          file: { status: "present", digest: `sha256:${"a".repeat(64)}`, bytes: 10 },
          state: "disabled",
        },
        { name: "linked", file: { status: "link" } },
      ],
    });
    const rowText = (name: string): string =>
      screen.getByRole("listitem", { name }).textContent ?? "";
    expect(rowText("triage")).toContain("Enabled");
    expect(rowText("release-notes")).toContain("Needs review");
    expect(rowText("nightly")).toContain("Changed since review");
    expect(rowText("paused-one")).toContain("Disabled");
    expect(rowText("broken")).toContain("Invalid");
    expect(rowText("linked")).toContain("Invalid");
    expect(rowText("linked")).toMatch(/link/i);
  });

  it("says when each workflow last ran, and a dash for one that never did", () => {
    const earlier = workflowRunSummaryFixture({ startedAt: "2026-12-14T08:00:00.000Z" });
    renderDefinitions(workflowDefinitionsPageFixture(), {
      recentRuns: { items: [workflowRunSummaryFixture(), earlier] },
    });
    expect(screen.getByRole("listitem", { name: "triage" })).toHaveTextContent("Last run 2h ago");
    expect(screen.getByRole("listitem", { name: "release-notes" })).toHaveTextContent(
      "—No runs yet",
    );
  });

  it("keeps the workflows whose name holds the search, and says where the files live", () => {
    renderDefinitions(workflowDefinitionsPageFixture(), { query: "NOTES" });
    expect(screen.getAllByRole("listitem").map((row) => row.getAttribute("aria-label"))).toEqual([
      "release-notes",
    ]);
    expect(
      screen.getByText("Workflow files live in .octant/workflows in the Project's folder."),
    ).toBeInTheDocument();
  });

  it("offers the action each state allows", async () => {
    const user = userEvent.setup();
    const props = renderDefinitions();
    await user.click(
      within(screen.getByRole("listitem", { name: "release-notes" })).getByRole("button", {
        name: "Review",
      }),
    );
    expect(props.onReview).toHaveBeenCalledWith("release-notes");
    await chooseMore(user, "triage", "Review");
    expect(props.onReview).toHaveBeenCalledWith("triage");
    expect(props.onDisable).not.toHaveBeenCalled();
    await user.click(
      within(screen.getByRole("listitem", { name: "triage" })).getByRole("button", {
        name: "Start",
      }),
    );
    expect(props.onStart).toHaveBeenCalledWith("triage");
  });

  it("says why a Project's folder lists nothing", () => {
    renderDefinitions({ status: "no-folder" });
    expect(screen.getByText(/\.octant\/workflows\//)).toBeTruthy();
  });

  it("Disable says active runs become Revoked before it sends", async () => {
    const user = userEvent.setup();
    const props = renderDefinitions();
    await chooseMore(user, "triage", "Disable…");
    expect(props.onDisable).not.toHaveBeenCalled();
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText(/active runs become Revoked/i)).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Disable workflow" }));
    expect(props.onDisable).toHaveBeenCalledWith("triage");
  });

  it("draws one button on a row, its next step, and the rest in the row's menu", async () => {
    const user = userEvent.setup();
    renderDefinitions(workflowDefinitionsPageFixture(), { onTriggers: vi.fn() });
    const row = within(screen.getByRole("listitem", { name: "triage" }));
    expect(row.getAllByRole("button").map((button) => button.textContent)).toEqual(["Start", ""]);
    await user.click(row.getByRole("button", { name: "More actions for triage" }));
    expect((await screen.findAllByRole("menuitem")).map((item) => item.textContent)).toEqual([
      "Review",
      "Triggers",
      "Disable…",
    ]);
  });

  it("keeps Disable for an enabled workflow whose file changed or disappeared", async () => {
    const user = userEvent.setup();
    const active = baseItems()[0]?.enabled;
    const present = { status: "present", digest: `sha256:${"a".repeat(64)}`, bytes: 10 } as const;
    renderDefinitions({
      status: "page",
      items: [
        { name: "edited", file: present, state: "changed-since-review", enabled: active },
        { name: "deleted", file: { status: "missing" }, enabled: active },
        { name: "retired", file: present, state: "disabled" },
      ],
    });
    const button = (name: string, label: string) =>
      within(screen.getByRole("listitem", { name })).queryByRole("button", { name: label });
    expect(button("edited", "Review")).not.toBeNull();
    // With nothing else to do, Disable is the row's own button.
    expect(button("deleted", "Disable…")).not.toBeNull();
    expect(button("retired", "Disable…")).toBeNull();
    expect(button("retired", "More actions for retired")).toBeNull();
    expect(button("edited", "Start")).toBeNull();
    expect(button("deleted", "Start")).toBeNull();
    await user.click(screen.getByRole("button", { name: "More actions for edited" }));
    expect(await screen.findByRole("menuitem", { name: "Disable…" })).toBeVisible();
  });
});

describe("the workflow start dialog", () => {
  const schema = {
    type: "object",
    required: ["count"],
    properties: { count: { type: "number" } },
  };

  it("checks the input against the workflow's input schema before sending", async () => {
    const user = userEvent.setup();
    const onStart = vi.fn(done);
    render(
      <WorkflowStartDialog
        open
        name="triage"
        inputSchema={schema}
        onStart={onStart}
        onClose={vi.fn()}
      />,
    );
    const field = screen.getByRole("textbox", { name: "Input (JSON)" });
    fireEvent.change(field, { target: { value: "{nope" } });
    await user.click(screen.getByRole("button", { name: "Start" }));
    expect(screen.getByText(/not valid JSON/i)).toBeTruthy();
    fireEvent.change(field, { target: { value: '{"count":"x"}' } });
    await user.click(screen.getByRole("button", { name: "Start" }));
    expect(screen.getByRole("alert").textContent).toContain("$.count");
    expect(onStart).not.toHaveBeenCalled();
    fireEvent.change(field, { target: { value: '{"count":2}' } });
    await user.click(screen.getByRole("button", { name: "Start" }));
    expect(onStart).toHaveBeenCalledWith({ count: 2 });
  });

  it("shows the host's words when it refuses the start", async () => {
    const user = userEvent.setup();
    const onStart = vi.fn(
      (): Promise<WorkflowCommandOutcome> =>
        Promise.resolve({ status: "refused", reason: "changed-since-review" }),
    );
    render(
      <WorkflowStartDialog
        open
        name="triage"
        inputSchema={undefined}
        onStart={onStart}
        onClose={vi.fn()}
      />,
    );
    fireEvent.change(screen.getByRole("textbox", { name: "Input (JSON)" }), {
      target: { value: "{}" },
    });
    await user.click(screen.getByRole("button", { name: "Start" }));
    expect(await screen.findByText(/changed since you reviewed it/i)).toBeTruthy();
  });
});
