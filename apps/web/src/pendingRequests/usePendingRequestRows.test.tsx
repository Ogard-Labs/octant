import type { ThreadPendingRequest } from "@octant/contracts/pending-requests";
import { render, renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { codeQuestion } from "../palette/pendingRequests.test-fixtures";
import { PendingRequestRow } from "./PendingRequestRow";
import { requestSlotAnswers } from "./PendingRequestSlot";
import {
  answeredOnlyInThread,
  answerPendingRequest,
  pendingRequestChoices,
  type PendingRequestAnswerClients,
} from "./pendingRequests";
import { usePendingRequestRows, type PendingRequestRowsSource } from "./usePendingRequestRows";

const NOW = Date.parse("2026-10-06T08:10:00.000Z");
const UNOPENED = "a".repeat(64);
const OPENED = "b".repeat(64);

function listed(deferralKey: string, threadId: string): ThreadPendingRequest {
  return { ...codeQuestion(), deferralKey, threadId } as ThreadPendingRequest;
}

/** One question in a Project the window has not opened, and one in a Project it has. */
async function readBoth() {
  const defer = vi.fn(async () => true);
  const list = vi.fn(async () => ({
    requests: [listed(UNOPENED, "thread-unopened"), listed(OPENED, "thread-opened")],
    truncated: false,
    answerInThread: [UNOPENED],
  }));
  const source = {
    pendingRequestClient: { list, defer, resolveDecision: async () => true },
    answerClients: {} as PendingRequestAnswerClients,
    feedRevision: 0,
    settings: undefined,
    workspace: undefined,
    modes: ["chat", "work", "code"],
    now: NOW,
  } as unknown as PendingRequestRowsSource;
  const { result } = renderHook(() => usePendingRequestRows(source));
  await waitFor(() => expect(result.current.rows).toHaveLength(2));
  const [unopened, opened] = result.current.rows!.map((entry) => entry.request);
  return { defer, list, result, unopened: unopened!, opened: opened! };
}

describe("a request in a Project this window has not opened", () => {
  it("is marked by the one read, and only it is", async () => {
    const { list, unopened, opened } = await readBoth();
    expect(answeredOnlyInThread(unopened)).toBe(true);
    expect(answeredOnlyInThread(opened)).toBe(false);
    expect(pendingRequestChoices(unopened)).toEqual([]);
    expect(pendingRequestChoices(opened)).not.toEqual([]);
    expect(list).toHaveBeenCalledOnce();
  });

  it("names its thread when it is snoozed", async () => {
    const { defer, result, unopened, opened } = await readBoth();
    await result.current.defer(unopened, null);
    expect(defer).toHaveBeenLastCalledWith({
      key: UNOPENED,
      threadId: "thread-unopened",
      until: null,
    });
    await result.current.defer(opened, null);
    expect(defer).toHaveBeenLastCalledWith({ key: OPENED, until: null });
  });

  it("shows its words with Answer… and Snooze, and Answer… opens the thread", async () => {
    const user = userEvent.setup();
    const { unopened } = await readBoth();
    const onAnswer = vi.fn();
    const onOpenThread = vi.fn();
    render(
      <PendingRequestRow
        now={NOW}
        onAnswer={onAnswer}
        onDefer={async () => true}
        onOpenThread={onOpenThread}
        presentation="decisions"
        request={unopened}
      />,
    );
    const row = screen.getByRole("group");
    expect(within(row).getByText("Which branch should I base this on?")).toBeInTheDocument();
    expect(within(row).queryByRole("button", { name: /main/ })).toBeNull();
    expect(within(row).getByRole("button", { name: /Snooze/ })).toBeInTheDocument();
    await user.click(within(row).getByRole("button", { name: /^Answer/ }));
    expect(onOpenThread).toHaveBeenCalledExactlyOnceWith(unopened);
    expect(onAnswer).not.toHaveBeenCalled();
  });

  it("offers Answer… in a slot and sends no answer to the host", async () => {
    const { unopened } = await readBoth();
    const openThread = vi.fn();
    const answers = requestSlotAnswers(
      unopened,
      { deferred: false, questionnaire: false },
      { answer: vi.fn(), openThread },
    );
    expect(answers.map((answer) => answer.words)).toEqual(["Answer…"]);
    const executeOperation = vi.fn();
    const sent = await answerPendingRequest(
      { checkoutThreadClient: { executeOperation } } as unknown as PendingRequestAnswerClients,
      unopened,
      { kind: "choice", label: "main" },
    );
    expect(sent.status).not.toBe("answered");
    expect(executeOperation).not.toHaveBeenCalled();
  });
});
