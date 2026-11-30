import type { CodeOperationApprovalClient } from "@octant/client-runtime";
import {
  decodeCodeApprovalId,
  decodeCodeOperationApprovalChallenge,
  type CodeApprovalId,
} from "@octant/contracts";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { useDeviceApprovals } from "./deviceApprovals";

const threadId = "20000000-0000-4000-8000-000000000001";
const checkoutId = "30000000-0000-4000-8000-000000000001";
const command = {
  kind: "stage-git-hunks",
  threadId,
  checkoutId,
  operationId: "40000000-0000-4000-8000-000000000001",
  comparisonOperationId: "40000000-0000-4000-8000-000000000002",
  selected: ["hunk-1"],
  authorization: { kind: "none" },
} as never;
const challenge = decodeCodeOperationApprovalChallenge({
  challengeId: "70000000-0000-4000-8000-000000000001",
  effectDigest: "a".repeat(64),
  contextDigest: "b".repeat(64),
  projectId: "80000000-0000-4000-8000-000000000001",
  threadId,
  threadTitle: "Fix login",
  checkoutId,
  repositoryId: `repo_${"c".repeat(64)}`,
  checkoutHead: { kind: "branch", name: "main", oid: "d".repeat(40) },
  message: "Stage 1 hunk?",
  detail: "Index → Working tree\nsrc/login.ts: −10,2 +10,3",
});
const approvalId = decodeCodeApprovalId("50000000-0000-4000-8000-000000000001");

function Asker(props: { readonly client: CodeOperationApprovalClient }) {
  const approvals = useDeviceApprovals(props.client);
  const [answer, setAnswer] = useState<string>("none yet");
  return (
    <>
      <button
        onClick={() =>
          void approvals
            .operation?.(command)
            .then((approved: CodeApprovalId | undefined) => setAnswer(approved ?? "refused"))
        }
        type="button"
      >
        Stage
      </button>
      <output>{answer}</output>
      {approvals.prompt}
    </>
  );
}

function client(overrides: Partial<CodeOperationApprovalClient> = {}) {
  return {
    ask: vi.fn(async () => ({ status: "asking", challenge }) as const),
    confirm: vi.fn(async () => approvalId),
    cancel: vi.fn(async () => undefined),
    ...overrides,
  } satisfies CodeOperationApprovalClient;
}

describe("a paired device's own confirmation", () => {
  it("shows the computer's wording and mints the approval only when the person approves", async () => {
    const approvals = client();
    render(<Asker client={approvals} />);

    fireEvent.click(screen.getByRole("button", { name: "Stage" }));
    const dialog = await screen.findByRole("dialog", { name: "Stage 1 hunk?" });
    expect(dialog).toHaveTextContent("src/login.ts: −10,2 +10,3");
    expect(approvals.ask).toHaveBeenCalledWith({ effect: { kind: "operation", command } });
    expect(approvals.confirm).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Approve once" }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(approvalId));
    expect(approvals.confirm).toHaveBeenCalledWith(challenge);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("cancels the challenge when the person declines, and sends nothing", async () => {
    const approvals = client();
    render(<Asker client={approvals} />);

    fireEvent.click(screen.getByRole("button", { name: "Stage" }));
    await screen.findByRole("dialog", { name: "Stage 1 hunk?" });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("refused"));
    expect(approvals.cancel).toHaveBeenCalledWith(challenge);
    expect(approvals.confirm).not.toHaveBeenCalled();
  });

  it("says why when the computer refuses to ask, and shows no question", async () => {
    const approvals = client({
      ask: vi.fn(async () => ({
        status: "refused" as const,
        message: "The host did not let this device confirm that action.",
      })),
    });
    render(<Asker client={approvals} />);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Stage" }));
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The host did not let this device confirm that action.",
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("refused");
  });
});
