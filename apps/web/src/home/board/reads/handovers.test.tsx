import type { ReceivedHandoverView } from "@octant/contracts";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { ThreadMoveClient } from "../../../environment/threadMove/threadMoveClient";
import { boardSources, findWidget, renderWidget } from "../HomeBoard.test-fixtures";

const HANDOVER = "12345678-1234-4234-8234-123456789012";
const PROJECT = "44444444-4444-4444-8444-444444444444";
const NEW_THREAD = "88888888-8888-4888-8888-888888888888";

function handover(
  overrides: Partial<{
    id: string;
    title: string;
    projects: ReceivedHandoverView["projects"];
    remote: string;
  }> = {},
): ReceivedHandoverView {
  return {
    handoverId: (overrides.id ?? HANDOVER) as never,
    title: overrides.title ?? "Fix the flaky test",
    branch: "feature/flaky",
    repositoryRemote: overrides.remote ?? "git@github.com:person/octant.git",
    originMemberId: "33333333-3333-4333-8333-333333333333" as never,
    originName: "Laptop",
    projects: overrides.projects ?? [{ projectId: PROJECT as never, title: "octant" }],
    receivedAt: "2026-11-08T12:00:00.000Z" as never,
  };
}

function renderHandovers(client: Partial<ThreadMoveClient>, onOpenThread = vi.fn()) {
  return renderWidget(
    "handovers",
    "wide",
    boardSources({ handovers: { client: client as ThreadMoveClient, onOpenThread } }),
  );
}

describe("Handovers on Home", () => {
  it("shows a handover that arrives while Home is already open", async () => {
    let arrived = false;
    renderHandovers({
      handoversList: async () => ({ status: "listed", handovers: arrived ? [handover()] : [] }),
    });
    const tile = await findWidget("Handovers");
    expect(await within(tile).findByText("No handovers waiting.")).toBeVisible();

    arrived = true;
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });

    expect(await within(tile).findByText("Fix the flaky test")).toBeVisible();
  });

  it("continues a handover in the one fitting Project and opens the thread it became", async () => {
    const user = userEvent.setup();
    const continued: Array<{ handoverId: string; projectId: string }> = [];
    const opened = vi.fn();
    renderHandovers(
      {
        handoversList: async () => ({ status: "listed", handovers: [handover()] }),
        handoversContinue: async (request) => {
          continued.push(request);
          return { status: "continued", thread: { mode: "code", threadId: NEW_THREAD } };
        },
      },
      opened,
    );
    const tile = await findWidget("Handovers");
    expect(await within(tile).findByText("Fix the flaky test")).toBeVisible();
    expect(within(tile).getByText(/From Laptop/)).toBeVisible();

    await user.click(
      within(tile).getByRole("button", { name: "Continue handover Fix the flaky test" }),
    );

    await waitFor(() => expect(opened).toHaveBeenCalledWith(NEW_THREAD));
    expect(continued).toEqual([{ handoverId: HANDOVER, projectId: PROJECT }]);
  });

  it("lists every handover from See all, so one past the tile's slots can still be continued", async () => {
    const user = userEvent.setup();
    const continued: Array<{ handoverId: string; projectId: string }> = [];
    const opened = vi.fn();
    const fourth = "12345678-1234-4234-8234-123456789016";
    renderHandovers(
      {
        handoversList: async () => ({
          status: "listed",
          handovers: [
            ...[1, 2, 3].map((n) =>
              handover({
                id: `12345678-1234-4234-8234-12345678901${String(n)}`,
                title: `Stranded ${String(n)}`,
                projects: [],
              }),
            ),
            handover({ id: fourth, title: "Ship the release notes" }),
          ],
        }),
        handoversContinue: async (request) => {
          continued.push(request);
          return { status: "continued", thread: { mode: "code", threadId: NEW_THREAD } };
        },
      },
      opened,
    );
    const tile = await findWidget("Handovers");
    expect(await within(tile).findByText("Stranded 3")).toBeVisible();
    expect(within(tile).queryByText("Ship the release notes")).toBeNull();

    await user.click(within(tile).getByRole("button", { name: "See all of Handovers" }));
    const all = await screen.findByRole("dialog", { name: "Handovers" });
    expect(within(all).getAllByRole("listitem")).toHaveLength(4);
    await user.click(
      within(all).getByRole("button", { name: "Continue handover Ship the release notes" }),
    );

    await waitFor(() => expect(opened).toHaveBeenCalledWith(NEW_THREAD));
    expect(continued).toEqual([{ handoverId: fourth, projectId: PROJECT }]);
  });

  it("offers Continue once a Project that fits appears on a later read", async () => {
    let projects: ReceivedHandoverView["projects"] = [];
    renderHandovers({
      handoversList: async () => ({ status: "listed", handovers: [handover({ projects })] }),
    });
    const continueButton = () =>
      screen.getByRole("button", { name: "Continue handover Fix the flaky test" });
    await waitFor(() => expect(continueButton()).toBeDisabled());

    projects = [{ projectId: PROJECT as never, title: "octant" }];
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });

    await waitFor(() => expect(continueButton()).toBeEnabled());
  });

  it("says why it cannot continue without a Project bound to the repository", async () => {
    renderHandovers({
      handoversList: async () => ({
        status: "listed",
        handovers: [handover({ projects: [], remote: "git@github.com:person/other.git" })],
      }),
    });

    expect(
      await screen.findByText("No Code Project here is bound to that repository."),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Continue handover Fix the flaky test" }),
    ).toBeDisabled();
  });

  it("says Handovers continue in the desktop app where this window cannot continue one", async () => {
    renderWidget("handovers", "wide", boardSources());

    expect(
      await within(await findWidget("Handovers")).findByText(
        "Handovers continue in the desktop app.",
      ),
    ).toBeVisible();
  });
});
