// @vitest-environment jsdom
import type { ThreadId } from "@octant/contracts/thread-id";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { projectOf, PROJECT_IDS } from "../projects/coordinatorPlaces.test-support";
import { CoordinatorPlacesHost } from "./CoordinatorPlacesHost";

const { home, docs, site } = PROJECT_IDS;
const THREAD = "10000000-0000-4000-8000-000000000042" as ThreadId;
const DIGEST = "b".repeat(64);
const PROJECTS = [projectOf(home, "Octant"), projectOf(docs, "Docs"), projectOf(site, "Site")];

afterEach(cleanup);

function setup(thread: object | undefined) {
  const controller = {
    setThreadCoordinator: vi.fn(async () => ({ status: "ok" as const })),
    setThreadCoordinatorScope: vi.fn(
      async (): Promise<{ status: "ok" } | { status: "refused"; message: string }> => ({
        status: "ok",
      }),
    ),
    previewThreadCoordinatorChange: vi.fn(async () => ({
      status: "ready" as const,
      digest: DIGEST,
      effects: [],
    })),
  };
  const onClose = vi.fn();
  const view = (listed: object | undefined) => (
    <CoordinatorPlacesHost
      controller={
        {
          ...controller,
          bootstrap: { threads: listed === undefined ? [] : [listed] },
        } as unknown as Parameters<typeof CoordinatorPlacesHost>[0]["controller"]
      }
      onClose={onClose}
      projects={PROJECTS}
      threadId={THREAD}
    />
  );
  const { rerender } = render(view(thread));
  return { controller, onClose, relist: (next: object | undefined) => rerender(view(next)) };
}
const ordinary = { id: THREAD, title: "Backlog", projectId: home, version: 4 };
const scope = {
  projects: [{ projectId: docs, entryId: "e", addedAt: "2026-12-01T00:00:00.000Z" }],
};

describe("Projects & folders of a thread", () => {
  it("shows a coordinator's places, asks what a change reaches and saves with that answer", async () => {
    const user = userEvent.setup();
    const { controller, onClose } = setup({
      ...ordinary,
      coordinator: true,
      coordinatorScope: scope,
    });
    await act(() => vi.dynamicImportSettled());
    expect(await screen.findByRole("checkbox", { name: "Docs" })).toBeChecked();
    await user.click(screen.getByRole("checkbox", { name: "Docs" }));
    await user.click(screen.getByRole("checkbox", { name: "Site" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    const places = { projectIds: [site], folders: [] };
    expect(controller.previewThreadCoordinatorChange).toHaveBeenCalledExactlyOnceWith(THREAD, {
      kind: "scope",
      places,
    });
    expect(controller.setThreadCoordinatorScope).toHaveBeenCalledExactlyOnceWith(
      THREAD,
      places,
      DIGEST,
      4,
    );
    expect(controller.setThreadCoordinator).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("makes the thread a coordinator first, and tries only the places again after a refusal", async () => {
    const user = userEvent.setup();
    const { controller, onClose, relist } = setup(ordinary);
    controller.setThreadCoordinatorScope.mockResolvedValueOnce({
      status: "refused",
      message: "Docs was archived.",
    });
    await act(() => vi.dynamicImportSettled());
    await user.click(await screen.findByRole("checkbox", { name: "Docs" }));
    const make = screen.getByRole("button", { name: "Make coordinator" });
    await user.click(make);
    expect(controller.setThreadCoordinator).toHaveBeenCalledExactlyOnceWith(
      THREAD,
      true,
      undefined,
    );
    expect(
      await screen.findByText("It coordinates its home Project only. Docs was archived."),
    ).toBeVisible();
    expect(onClose).not.toHaveBeenCalled();

    // The list now holds the thread as a coordinator, and the dialog stays.
    relist({ ...ordinary, coordinator: true, version: 5 });
    expect(screen.getByRole("combobox", { name: "Workers start at" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(controller.setThreadCoordinator).toHaveBeenCalledOnce();
    expect(controller.setThreadCoordinatorScope).toHaveBeenCalledTimes(2);
  });

  it("makes a coordinator of the home Project alone without a second change", async () => {
    const user = userEvent.setup();
    const { controller, onClose } = setup(ordinary);
    await act(() => vi.dynamicImportSettled());
    await user.click(await screen.findByRole("button", { name: "Make coordinator" }));
    expect(controller.setThreadCoordinator).toHaveBeenCalledOnce();
    expect(controller.setThreadCoordinatorScope).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("goes away when the thread stops coordinating or leaves the list", async () => {
    for (const next of [ordinary, undefined]) {
      const { relist, onClose } = setup({ ...ordinary, coordinator: true });
      await act(() => vi.dynamicImportSettled());
      await screen.findByRole("dialog", { name: "Projects & folders" });
      expect(onClose).not.toHaveBeenCalled();
      relist(next);
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      // The app forgets the thread, so the menu opens the dialog again.
      expect(onClose).toHaveBeenCalled();
      cleanup();
    }
  });
});
