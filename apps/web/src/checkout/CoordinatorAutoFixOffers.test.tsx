import { CheckoutThreadClientFailure } from "@octant/client-runtime/checkout-thread-client";
import { decodeProjectId, decodeThreadId, type ThreadId } from "@octant/contracts";
import {
  AUTO_FIX_OFFER,
  MERGE_WHEN_READY_OFFER,
  PULL_REQUEST_HANDOFF_HEADING,
} from "@octant/domain/code-pull-request-switch-policy";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  THREAD_ACTIVITY_RECOVERY_MS,
  ThreadActivityRevisionsProvider,
} from "../polling/ThreadActivityRevisions";
import {
  CoordinatorAutoFixOffers,
  type CoordinatorAutoFixClient,
  type CoordinatorAutoFixOffersProps,
} from "./CoordinatorAutoFixOffers";
import type { CoordinatorWorkerRow } from "./coordinatorWorkerPanel";

const projectId = decodeProjectId("00000000-0000-4000-8000-000000000901");
const API = "40000000-0000-4000-8000-0000000000a1";
const UI = "40000000-0000-4000-8000-0000000000a2";
const DOCS = "40000000-0000-4000-8000-0000000000a3";

const target = (number: number) => ({
  projectId,
  repositoryOwner: "acme",
  repositoryName: "app",
  number,
});
const fix = (number: number) => `acme/app#${String(number)} ${AUTO_FIX_OFFER}`;

function worker(
  threadId: string,
  title: string,
  open: ReadonlyArray<number>,
  state: CoordinatorWorkerRow["state"] = "in-review",
): CoordinatorWorkerRow {
  return {
    threadId,
    title,
    projectId,
    state,
    modelLabel: "Sonnet 5.5",
    ...(open.length === 0 ? {} : { openPullRequests: open.map(target) as never }),
  };
}

const api = worker(API, "API changes", [41]);
const ui = worker(UI, "UI changes", [42]);
const docs = worker(DOCS, "Docs", [43]);

/** Each worker's own Pull request updates, as the host keeps them. */
function setup(
  lines: Readonly<Record<string, ReadonlyArray<string>>>,
  over: Partial<CoordinatorAutoFixOffersProps> = {},
) {
  const updates = new Map(Object.entries(lines));
  const client = {
    readFollowUp: vi.fn(async (threadId: ThreadId) => {
      const kept = updates.get(String(threadId)) ?? [];
      return {
        threadId,
        followUpVersion: 1,
        ...(kept.length === 0
          ? {}
          : {
              followUp: {
                threadId,
                state: "open",
                origin: "automatic",
                reason: PULL_REQUEST_HANDOFF_HEADING + kept.join("\n"),
                triggerSequence: 2,
                acknowledgedThroughSequence: 0,
                createdAt: "2026-12-29T09:00:00.000Z",
              },
            }),
      } as never;
    }),
    queryProjectPullRequestSwitches: vi.fn(
      async () => ({ autoFix: { status: "off" }, autoFixAttempts: 2 }) as never,
    ),
    setProjectPullRequestAutoFix: vi.fn(async () => ({ status: "applied" }) as never),
  } satisfies CoordinatorAutoFixClient;
  const props: CoordinatorAutoFixOffersProps = {
    client,
    workers: [api, ui, docs],
    mayStartAutoFix: true,
    onOpenWorker: vi.fn(),
    onDismissLine: vi.fn(async (threadId, line) => {
      const kept = updates.get(String(threadId)) ?? [];
      updates.set(
        String(threadId),
        kept.filter((entry) => entry !== line),
      );
      return true;
    }),
    conversationAt: "message-1",
    ...over,
  };
  return { client, props, updates };
}

const offers = () => screen.findByRole("region", { name: "Workers' pull requests" });
const enabledFor = (threadId: string, number: number) => ({
  kind: "enable",
  target: target(number),
  threadId: decodeThreadId(threadId),
});

/** The offers in a window that hears of changed follow-ups. */
function heard(props: CoordinatorAutoFixOffersProps, threadFollowUps = 1) {
  return (
    <ThreadActivityRevisionsProvider
      value={{ browserCaptures: 0, toolApprovals: 0, threadFollowUps, threadMessageQueue: 0 }}
    >
      <CoordinatorAutoFixOffers {...props} />
    </ThreadActivityRevisionsProvider>
  );
}

describe("the workers' Auto-fix offers at their coordinator", () => {
  it("starts nothing until the person clicks, then starts it for the worker that opened the pull request", async () => {
    const user = userEvent.setup();
    const { client, props } = setup({ [API]: [fix(41)] });
    render(<CoordinatorAutoFixOffers {...props} />, { reactStrictMode: true });
    const section = await offers();
    expect(section).toHaveTextContent("Watch #41 and fix failing checks?");
    expect(section).toHaveTextContent("at most 2 times for each failure");
    expect(client.setProjectPullRequestAutoFix).not.toHaveBeenCalled();
    // One offer needs no second button that would do the same.
    expect(within(section).queryByRole("button", { name: /for all/ })).toBeNull();

    await user.dblClick(
      within(section).getByRole("button", { name: "Start Auto-fix for acme/app#41" }),
    );
    expect(client.setProjectPullRequestAutoFix).toHaveBeenCalledExactlyOnceWith(
      enabledFor(API, 41),
    );
    expect(props.onDismissLine).toHaveBeenCalledExactlyOnceWith(decodeThreadId(API), fix(41));
    expect(await screen.findByRole("status")).toHaveTextContent("Auto-fix is on for acme/app#41.");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("starts it for every worker with one click, each for its own thread", async () => {
    const user = userEvent.setup();
    const { client, props } = setup({ [API]: [fix(41)], [UI]: [fix(42)], [DOCS]: [fix(43)] });
    render(<CoordinatorAutoFixOffers {...props} />);
    const section = await offers();
    expect(section).toHaveTextContent("Watch 3 pull requests and fix failing checks?");
    expect(within(section).getAllByRole("listitem")).toHaveLength(3);
    await user.click(within(section).getByRole("button", { name: "Start Auto-fix for all 3" }));
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Auto-fix is on for acme/app#41, acme/app#42, acme/app#43.",
    );
    expect(vi.mocked(client.setProjectPullRequestAutoFix).mock.calls).toEqual([
      [enabledFor(API, 41)],
      [enabledFor(UI, 42)],
      [enabledFor(DOCS, 43)],
    ]);
    expect(props.onDismissLine).toHaveBeenCalledTimes(3);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("keeps a refused one with its reason and starts the rest", async () => {
    const user = userEvent.setup();
    const { client, props } = setup({ [API]: [fix(41)], [UI]: [fix(42)], [DOCS]: [fix(43)] });
    vi.mocked(client.setProjectPullRequestAutoFix)
      .mockResolvedValueOnce({ status: "applied" } as never)
      .mockResolvedValueOnce({ status: "refused", reason: "thread-not-linked" } as never);
    render(<CoordinatorAutoFixOffers {...props} />);
    await user.click(
      within(await offers()).getByRole("button", { name: "Start Auto-fix for all 3" }),
    );
    const left = await screen.findByText(/the thread is not linked/);
    const rows = screen.getAllByRole("listitem");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toContainElement(left);
    expect(rows[0]).toHaveTextContent("UI changes");
    expect(screen.getByText("Auto-fix is on for acme/app#41, acme/app#43.")).toBeVisible();
    expect(props.onDismissLine).not.toHaveBeenCalledWith(decodeThreadId(UI), fix(42));

    // The person may try that one again, and the receipt names all three.
    await user.click(screen.getByRole("button", { name: "Start Auto-fix for acme/app#42" }));
    expect(
      await screen.findByText("Auto-fix is on for acme/app#41, acme/app#43, acme/app#42."),
    ).toBeVisible();
    expect(screen.queryByText(/the thread is not linked/)).toBeNull();
  });

  it("keeps the reason one was refused while the person answers another", async () => {
    const user = userEvent.setup();
    const { client, props } = setup({ [API]: [fix(41)], [UI]: [fix(42)], [DOCS]: [fix(43)] });
    vi.mocked(client.setProjectPullRequestAutoFix).mockResolvedValueOnce({
      status: "refused",
      reason: "thread-not-linked",
    } as never);
    render(<CoordinatorAutoFixOffers {...props} />);
    await user.click(await screen.findByRole("button", { name: "Start Auto-fix for acme/app#41" }));
    const reason = await screen.findByText(/the thread is not linked/);
    await user.click(screen.getByRole("button", { name: "Not now for acme/app#42" }));
    await user.click(screen.getByRole("button", { name: "Start Auto-fix for acme/app#43" }));
    expect(await screen.findByText("Auto-fix is on for acme/app#43.")).toBeVisible();
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    expect(reason).toBeVisible();
  });

  it("says what it started although a message arrived in the meantime", async () => {
    const user = userEvent.setup();
    const { client, props } = setup({ [API]: [fix(41)] });
    let applied: (outcome: never) => void = () => undefined;
    vi.mocked(client.setProjectPullRequestAutoFix).mockReturnValueOnce(
      new Promise((resolve) => {
        applied = resolve;
      }),
    );
    const { rerender } = render(<CoordinatorAutoFixOffers {...props} />);
    await user.click(await screen.findByRole("button", { name: "Start Auto-fix for acme/app#41" }));
    rerender(<CoordinatorAutoFixOffers {...props} conversationAt="message-2" />);
    await act(async () => applied({ status: "applied" } as never));
    expect(await screen.findByText("Auto-fix is on for acme/app#41.")).toBeVisible();
    rerender(<CoordinatorAutoFixOffers {...props} conversationAt="message-3" />);
    expect(screen.queryByText("Auto-fix is on for acme/app#41.")).toBeNull();
  });

  it("asks again about an offer on screen, so one started from its pull request goes", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const { client, props } = setup({ [API]: [fix(41)] });
      const view = render(heard(props));
      await offers();
      vi.mocked(client.queryProjectPullRequestSwitches).mockResolvedValue({
        autoFix: { status: "on" },
      } as never);
      await act(() => vi.advanceTimersByTimeAsync(THREAD_ACTIVITY_RECOVERY_MS));
      expect(view.container).toBeEmptyDOMElement();
      // With nothing on screen, the window's own news is enough.
      await act(() => vi.advanceTimersByTimeAsync(0));
      vi.mocked(client.readFollowUp).mockClear();
      await act(() => vi.advanceTimersByTimeAsync(THREAD_ACTIVITY_RECOVERY_MS * 3));
      expect(client.readFollowUp).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("explains an unauthorized start, and answers one with Not now without starting any", async () => {
    const user = userEvent.setup();
    const { client, props } = setup({ [API]: [fix(41)], [UI]: [fix(42)] });
    vi.mocked(client.setProjectPullRequestAutoFix).mockRejectedValueOnce(
      new CheckoutThreadClientFailure({ category: "unauthorized", message: "Forbidden." }, 403),
    );
    render(<CoordinatorAutoFixOffers {...props} />);
    const section = await offers();
    await user.click(
      within(section).getByRole("button", { name: "Start Auto-fix for acme/app#41" }),
    );
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Auto-fix can be started only from this computer's Octant window or a device you paired at Full.",
    );
    vi.mocked(client.setProjectPullRequestAutoFix).mockClear();
    await user.click(within(section).getByRole("button", { name: "Not now for acme/app#41" }));
    await waitFor(() => expect(section).toHaveTextContent("Watch #42 and fix failing checks?"));
    expect(props.onDismissLine).toHaveBeenCalledExactlyOnceWith(decodeThreadId(API), fix(41));
    expect(client.setProjectPullRequestAutoFix).not.toHaveBeenCalled();
  });

  it("keeps an offer it could not dismiss, and says so", async () => {
    const user = userEvent.setup();
    const { props } = setup(
      { [API]: [fix(41)] },
      { onDismissLine: vi.fn().mockRejectedValue(new Error("Offline")) },
    );
    render(<CoordinatorAutoFixOffers {...props} />);
    await user.click(await screen.findByRole("button", { name: "Not now for acme/app#41" }));
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Octant could not dismiss the offer.",
    );
    expect(screen.getByRole("button", { name: "Start Auto-fix for acme/app#41" })).toBeEnabled();
  });

  it("allows Space and ignores Enter on every start button", async () => {
    const user = userEvent.setup();
    const { client, props } = setup({ [API]: [fix(41)], [UI]: [fix(42)] });
    render(<CoordinatorAutoFixOffers {...props} />);
    const section = await offers();
    for (const name of ["Start Auto-fix for acme/app#41", "Start Auto-fix for all 2"]) {
      within(section).getByRole("button", { name }).focus();
      await user.keyboard("{Enter}");
    }
    expect(client.setProjectPullRequestAutoFix).not.toHaveBeenCalled();
    await user.keyboard(" ");
    await waitFor(() => expect(client.setProjectPullRequestAutoFix).toHaveBeenCalledTimes(2));
  });

  it("names the worker, and opens it", async () => {
    const user = userEvent.setup();
    const { props } = setup({ [API]: [fix(41)] });
    render(<CoordinatorAutoFixOffers {...props} />);
    await user.click(within(await offers()).getByRole("button", { name: "API changes" }));
    expect(props.onOpenWorker).toHaveBeenCalledExactlyOnceWith(API);
  });

  it("offers nothing for a pull request that is over, already watched or not an Auto-fix offer", async () => {
    const { client, props } = setup(
      {
        // Its other pull request has merged since the offer was made.
        [API]: [fix(40), `acme/app#41 ${MERGE_WHEN_READY_OFFER}`, "acme/app#41 needs attention"],
        [UI]: [fix(42)],
        [DOCS]: [fix(43)],
      },
      { workers: [api, ui, worker(DOCS, "Docs", [43], "settled"), worker("x", "None", [])] },
    );
    vi.mocked(client.queryProjectPullRequestSwitches).mockResolvedValue({
      autoFix: { status: "on" },
    } as never);
    const view = render(<CoordinatorAutoFixOffers {...props} />);
    await waitFor(() =>
      expect(client.queryProjectPullRequestSwitches).toHaveBeenCalledExactlyOnceWith(target(42)),
    );
    await act(async () => undefined);
    expect(view.container).toBeEmptyDOMElement();
    // A settled worker and one without a pull request are not even read.
    expect(vi.mocked(client.readFollowUp).mock.calls.map(([threadId]) => String(threadId))).toEqual(
      [API, UI],
    );
  });

  it("leaves a reminder the person wrote alone, whatever it says", async () => {
    const { client, props } = setup({ [API]: [fix(41)] });
    vi.mocked(client.readFollowUp).mockImplementation(
      async (threadId) =>
        ({
          threadId,
          followUpVersion: 1,
          followUp: {
            state: "open",
            origin: "manual",
            reason: PULL_REQUEST_HANDOFF_HEADING + fix(41),
          },
        }) as never,
    );
    const view = render(<CoordinatorAutoFixOffers {...props} />);
    await waitFor(() => expect(client.readFollowUp).toHaveBeenCalled());
    await act(async () => undefined);
    expect(view.container).toBeEmptyDOMElement();
  });

  it("shows the offers without buttons where this client may not start Auto-fix", async () => {
    const { props } = setup({ [API]: [fix(41)], [UI]: [fix(42)] }, { mayStartAutoFix: false });
    render(<CoordinatorAutoFixOffers {...props} />);
    const section = await offers();
    expect(section).toHaveTextContent(
      "Start it from this computer's Octant window or a device you paired at Full.",
    );
    expect(
      within(section)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["API changes", "UI changes"]);
  });

  it("picks up a new offer when the window hears of one, and drops the receipt once the conversation goes on", async () => {
    const user = userEvent.setup();
    const { props, updates } = setup({ [API]: [fix(41)] });
    const at = (threadFollowUps: number, conversationAt: string) =>
      heard({ ...props, conversationAt }, threadFollowUps);
    const { rerender } = render(at(1, "message-1"));
    await user.click(await screen.findByRole("button", { name: "Start Auto-fix for acme/app#41" }));
    expect(await screen.findByText("Auto-fix is on for acme/app#41.")).toBeVisible();

    updates.set(UI, [fix(42)]);
    rerender(at(2, "message-1"));
    expect(await screen.findByText("Watch #42 and fix failing checks?")).toBeVisible();
    expect(screen.getByText("Auto-fix is on for acme/app#41.")).toBeVisible();

    rerender(at(2, "message-2"));
    expect(screen.queryByText("Auto-fix is on for acme/app#41.")).toBeNull();
    expect(screen.getByText("Watch #42 and fix failing checks?")).toBeVisible();
  });

  it("keeps a worker's offer through a read that failed, and never brings back one that was answered", async () => {
    const user = userEvent.setup();
    // The host answers with the old line although the start took.
    const { client, props } = setup(
      { [API]: [fix(41)], [UI]: [fix(42)] },
      { onDismissLine: vi.fn(async () => false) },
    );
    const { rerender } = render(heard(props));
    await user.click(await screen.findByRole("button", { name: "Start Auto-fix for acme/app#41" }));
    await waitFor(() => expect(screen.getAllByRole("listitem")).toHaveLength(1));

    vi.mocked(client.readFollowUp).mockClear().mockRejectedValue(new Error("Offline"));
    rerender(heard(props, 2));
    await waitFor(() => expect(client.readFollowUp).toHaveBeenCalledTimes(3));
    await act(async () => undefined);
    expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      expect.stringContaining("UI changes"),
    ]);
  });
});
