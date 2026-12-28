import type { AutomationClient } from "@octant/client-runtime";
import type {
  AutomationFinishWaitTargetsResponse,
  AutomationFollowUpRequest,
  AutomationSummary,
} from "@octant/contracts/automation";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  AUTOMATION_UI_TEST_IDS,
  automationSummaryFixture,
} from "@octant/domain/automation-fixtures";
import { EnvironmentFinishWaitPicker } from "./EnvironmentFinishWaitPicker";

const THIS_THREAD = "bb000000-0000-4000-8000-000000000001";
const LOCAL_OTHER_THREAD = "bb000000-0000-4000-8000-000000000002";
const REMOTE_THREAD = "cc000000-0000-4000-8000-000000000010";
const REMOTE_PROJECT = "cc000000-0000-4000-8000-000000000020";
const WORKSTATION_ID = "host-workstation-01";
const LAPTOP_ID = "host-laptop-02";
const OLDER_ID = "host-older-03";
const NO_ACCESS_ID = "host-locked-04";

function makeClient(response: AutomationFinishWaitTargetsResponse): AutomationClient {
  return {
    listFinishWaitTargets: vi.fn(async () => response),
  } as unknown as AutomationClient;
}

describe("EnvironmentFinishWaitPicker", () => {
  it("hides the Computer selector when no connected remote computers are returned", async () => {
    const onSubmit = vi.fn<(request: AutomationFollowUpRequest) => void>();
    render(
      <EnvironmentFinishWaitPicker
        busy={false}
        client={makeClient({
          kind: "automation-finish-wait-targets",
          targets: [
            {
              threadId: LOCAL_OTHER_THREAD as never,
              mode: "code",
              projectId: AUTOMATION_UI_TEST_IDS.project as never,
              projectName: "Reports",
              title: "Local refactor",
              status: "working",
              alreadyTurnFinished: false,
              alreadyDone: false,
              hostId: "local" as never,
            },
          ],
        })}
        existingRoutines={[]}
        mode="work"
        onClose={vi.fn()}
        onSubmit={onSubmit}
        projectId={AUTOMATION_UI_TEST_IDS.project}
        threadId={THIS_THREAD}
      />,
    );

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Wait for thread" })).toBeEnabled(),
    );
    expect(screen.getByRole("combobox", { name: "Watch thread" })).toHaveTextContent(
      "Local refactor (working)",
    );
    expect(screen.queryByRole("combobox", { name: "Computer" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("combobox", { name: "When" }));
    await userEvent.click(await screen.findByRole("option", { name: "It is settled" }));
    await userEvent.click(screen.getByRole("button", { name: "Wait for thread" }));
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ condition: "done", targetThreadId: LOCAL_OTHER_THREAD }),
    );
  });

  it("lets a person pick a thread on another connected computer and submits targetMemberId for follow-up and existing automation waits", async () => {
    const onSubmit = vi.fn<(request: AutomationFollowUpRequest) => void>();
    const onRunRoutineNow = vi.fn<(routine: AutomationSummary) => void>();
    const existingRoutine = automationSummaryFixture({
      displayName: "Deploy preview",
      targetPolicy: "new-thread",
    } as never);
    const client = makeClient({
      kind: "automation-finish-wait-targets",
      targets: [
        {
          threadId: LOCAL_OTHER_THREAD as never,
          mode: "code",
          projectId: AUTOMATION_UI_TEST_IDS.project as never,
          projectName: "Reports",
          title: "Local refactor",
          status: "working",
          alreadyTurnFinished: false,
          alreadyDone: false,
          hostId: "local" as never,
        },
        {
          threadId: REMOTE_THREAD as never,
          mode: "code",
          projectId: REMOTE_PROJECT as never,
          projectName: "Backend",
          title: "Nightly test run",
          status: "idle",
          alreadyTurnFinished: true,
          alreadyDone: false,
          hostId: WORKSTATION_ID as never,
          memberId: WORKSTATION_ID as never,
          memberName: "Workstation",
        },
      ],
      remoteMembers: [
        { memberId: WORKSTATION_ID as never, name: "Workstation", status: "available" },
        { memberId: LAPTOP_ID as never, name: "Laptop", status: "unreachable" },
        { memberId: OLDER_ID as never, name: "Old Mac", status: "unsupported" },
        { memberId: NO_ACCESS_ID as never, name: "Vault", status: "unauthorized" },
      ],
    });

    render(
      <EnvironmentFinishWaitPicker
        busy={false}
        client={client}
        existingRoutines={[existingRoutine]}
        mode="work"
        onClose={vi.fn()}
        onRunRoutineNow={onRunRoutineNow}
        onSubmit={onSubmit}
        projectId={AUTOMATION_UI_TEST_IDS.project}
        threadId={THIS_THREAD}
      />,
    );

    const computerSelect = await screen.findByRole("combobox", { name: "Computer" });
    await userEvent.click(computerSelect);
    await userEvent.click(await screen.findByRole("option", { name: "Workstation" }));

    expect(await screen.findByText(/already finished its last turn/i)).toBeInTheDocument();
    expect(screen.getByText(/Checks that computer periodically/i)).toBeInTheDocument();

    // Submit a same-thread follow-up waiting on Workstation's thread.
    await userEvent.click(screen.getByRole("button", { name: "Wait for thread" }));
    expect(onSubmit).toHaveBeenLastCalledWith(
      expect.objectContaining({
        kind: "arm-thread-finish-follow-up",
        action: "same-thread",
        targetThreadId: REMOTE_THREAD,
        targetProjectId: REMOTE_PROJECT,
        targetMemberId: WORKSTATION_ID,
        condition: "turn-finished",
      }),
    );

    // Switch action to existing automation -> Run now is offered, and submit carries targetMemberId.
    await userEvent.click(screen.getByRole("combobox", { name: "Then" }));
    await userEvent.click(
      await screen.findByRole("option", { name: "Run an existing automation once more" }),
    );
    await userEvent.click(screen.getByRole("button", { name: "Run now" }));
    expect(onRunRoutineNow).toHaveBeenCalledWith(existingRoutine);

    await userEvent.click(screen.getByRole("button", { name: "Wait for thread" }));
    expect(onSubmit).toHaveBeenLastCalledWith(
      expect.objectContaining({
        kind: "arm-routine-finish-wait",
        automationId: existingRoutine.id,
        targetThreadId: REMOTE_THREAD,
        targetProjectId: REMOTE_PROJECT,
        targetMemberId: WORKSTATION_ID,
        condition: "turn-finished",
      }),
    );

    // Unreachable remote computer shows clear notice and disables submit.
    await userEvent.click(screen.getByRole("combobox", { name: "Computer" }));
    await userEvent.click(await screen.findByRole("option", { name: "Laptop (unreachable)" }));
    expect(await screen.findByText(/Laptop is unreachable right now/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Wait for thread" })).toBeDisabled();

    // Older remote computer explains that it does not answer this yet.
    await userEvent.click(screen.getByRole("combobox", { name: "Computer" }));
    await userEvent.click(await screen.findByRole("option", { name: "Old Mac (needs update)" }));
    expect(await screen.findByText(/Old Mac does not answer this yet/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Wait for thread" })).toBeDisabled();

    // Computer without thread-read access shows a clear notice.
    await userEvent.click(screen.getByRole("combobox", { name: "Computer" }));
    await userEvent.click(await screen.findByRole("option", { name: "Vault (no thread access)" }));
    expect(
      await screen.findByText(/does not have thread-read access on Vault/i),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Wait for thread" })).toBeDisabled();
  });
});
