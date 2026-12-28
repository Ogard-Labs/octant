import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { MoveThreadToProjectDialog } from "./MoveThreadToProjectDialog";
import { ProjectIconContext } from "./ProjectIcon";
import { iconSourceFor } from "./projectIcon.test-support";

const project = (
  id: string,
  name: string,
  folder: string,
  type: "work" | "code" = "work",
  extra?: object,
) =>
  ({
    id,
    name,
    type,
    lifecycle: "active",
    binding: { canonicalRoot: folder },
    ...extra,
  }) as never;

const projects = [
  project("p-current", "Reports", "/Users/me/Docs/Reports"),
  project("p-same", "Reports (2)", "/Users/me/Docs/Reports"),
  project("p-parent", "All docs", "/Users/me/Docs"),
  project("p-other", "Taxes", "/Users/me/Taxes"),
  project("p-inside", "Q3", "/Users/me/Docs/Reports/Q3"),
  project("p-code", "App", "/Users/me/Docs/Reports", "code"),
];

function open(overrides: Partial<Parameters<typeof MoveThreadToProjectDialog>[0]> = {}) {
  const onMove = vi.fn(async () => ({ status: "ok" }) as const);
  const onClose = vi.fn();
  render(
    <MoveThreadToProjectDialog
      currentProjectId="p-current"
      mode="work"
      onClose={onClose}
      onMove={onMove}
      projects={projects}
      threadTitle="Draft brief"
      {...overrides}
    />,
  );
  return { onMove, onClose };
}

describe("move dialog Project icons", () => {
  it("draws a Project's own icon in its row and the Project's letters for one without", async () => {
    const { source } = iconSourceFor(["p-other"]);
    const onMove = vi.fn(async () => ({ status: "ok" }) as const);
    const { container } = render(
      <ProjectIconContext.Provider value={source}>
        <MoveThreadToProjectDialog
          currentProjectId="p-current"
          mode="work"
          onClose={vi.fn()}
          onMove={onMove}
          projects={projects}
          threadTitle="Draft brief"
        />
      </ProjectIconContext.Provider>,
    );
    await waitFor(() =>
      expect(container.ownerDocument.querySelectorAll("img.project-icon")).toHaveLength(1),
    );
    expect(
      screen.getByRole("radio", { name: /Taxes/ }).querySelector("img.project-icon"),
    ).not.toBeNull();
    expect(
      screen.getByRole("radio", { name: /All docs/ }).querySelector(".project-mark"),
    ).toHaveTextContent("AD");
  });
});

describe("moving a folder or checkout thread to another Project", () => {
  it("offers Add Project when no other Project of the thread's kind exists", async () => {
    const onCreateProject = vi.fn();
    open({
      currentProjectId: "p-code",
      mode: "code",
      onCreateProject,
    });
    expect(screen.getByText(/No other Project here can take this thread/)).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Add Project" }));
    expect(onCreateProject).toHaveBeenCalledOnce();
  });

  it("offers the Projects of its own kind whose folder is the thread's folder or contains it", async () => {
    const { onMove, onClose } = open();

    expect(screen.getByRole("radio", { name: /Reports \(2\)/ })).toBeEnabled();
    expect(screen.getByRole("radio", { name: /All docs/ })).toBeEnabled();
    expect(screen.queryByText("Reports", { exact: true })).toBeNull();
    expect(screen.queryByRole("radio", { name: /App/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Move" })).toBeDisabled();

    await userEvent.click(screen.getByRole("radio", { name: /All docs/ }));
    await userEvent.click(screen.getByRole("button", { name: "Move" }));

    expect(onMove).toHaveBeenCalledWith("p-parent");
    expect(onClose).toHaveBeenCalled();
  });

  it("disables a Project bound to a different folder and says why", () => {
    open();

    for (const name of [/Taxes/, /Q3/]) {
      const choice = screen.getByRole("radio", { name });
      expect(choice).toBeDisabled();
      expect(choice).toHaveAccessibleDescription(/different folder/);
    }
  });

  it("offers a checkout thread only the Projects bound to its own repository folder", () => {
    open({
      mode: "code",
      projects: [
        project("p-current", "App", "/Users/me/app", "code"),
        project("p-same", "App again", "/Users/me/app", "code"),
        project("p-parent", "Everything", "/Users/me", "code"),
      ],
    });

    expect(screen.getByRole("radio", { name: /App again/ })).toBeEnabled();
    const parent = screen.getByRole("radio", { name: /Everything/ });
    expect(parent).toBeDisabled();
    expect(parent).toHaveAccessibleDescription(/same repository folder/);
  });

  it("keeps the dialog open and shows the host's reason when it refuses the move", async () => {
    const { onClose } = open({
      onMove: vi.fn(async () => ({
        status: "refused" as const,
        message: "Wait for the running turn to finish before moving this thread.",
      })),
    });

    await userEvent.click(screen.getByRole("radio", { name: /All docs/ }));
    await userEvent.click(screen.getByRole("button", { name: "Move" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/running turn/);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("says so when no other Project can take the thread, naming the one it is in", () => {
    open({ projects: [projects[0]!, projects[5]!] });

    expect(screen.getByText(/belongs to .Reports.\./i)).toBeVisible();
    expect(screen.getByText(/no other Project here can take this thread/i)).toBeVisible();
  });

  it("greys every Project with the bound-folder refusal once the thread has a working folder", () => {
    open({
      projects: [projects[0]!, projects[1]!],
      threadWorkingFolderId: `folder_${"b".repeat(64)}`,
    });

    expect(screen.getByRole("radio", { name: /Reports/ })).toBeDisabled();
    expect(
      screen.getByText(
        /working folder is bound to its current Project\. Start a new thread in the destination Project/,
      ),
    ).toBeVisible();
  });

  it("greys every destination while a remote-root checkout cannot move", () => {
    open({
      mode: "code",
      projects: [projects[0]!, projects[5]!],
      threadCheckoutKind: "remote-root",
      threadCheckoutAvailability: "available",
    });

    expect(screen.getByRole("radio", { name: /App/ })).toBeDisabled();
    expect(screen.getByText(/The thread's checkout is unavailable\./)).toBeVisible();
  });

  it("greys every destination while the checkout is unavailable", () => {
    open({
      mode: "code",
      projects: [projects[0]!, projects[5]!],
      threadCheckoutKind: "managed-worktree",
      threadCheckoutAvailability: "unavailable",
    });

    expect(screen.getByRole("radio", { name: /App/ })).toBeDisabled();
    expect(screen.getByText(/The thread's checkout is unavailable\./)).toBeVisible();
  });

  it("does not refuse a plain-folder checkout on its own", () => {
    open({
      mode: "code",
      projects: [projects[0]!, projects[5]!],
      threadCheckoutKind: "plain-folder",
      threadCheckoutAvailability: "available",
    });

    expect(screen.getByRole("radio", { name: /App/ })).toBeEnabled();
  });

  it("says the model is unknown instead of claiming a policy refusal", () => {
    const restricted = project("p-locked", "Locked", "/Users/me/Docs/Reports", "work", {
      providerPolicy: { mode: "whitelist" as const, providerInstanceIds: [] },
    });
    open({
      projects: [projects[0]!, restricted],
      threadProvider: {
        id: "80000000-0000-4000-8000-0000000000aa",
        displayName: "Acme",
      } as never,
    });

    expect(screen.getByRole("radio", { name: /Locked/ })).toBeDisabled();
    expect(screen.getByText(/model is not known here/)).toBeVisible();
  });

  it("greys a Project whose provider policy does not allow the thread's provider", () => {
    const restricted = project("p-locked", "Locked", "/Users/me/Docs/Reports", "work", {
      providerPolicy: { mode: "whitelist" as const, providerInstanceIds: [] },
    });
    open({
      projects: [projects[0]!, restricted],
      threadProvider: {
        id: "80000000-0000-4000-8000-0000000000aa",
        displayName: "Acme",
      } as never,
      threadModel: {
        id: "80000000-0000-4000-8000-0000000000bb",
        displayName: "Acme 1",
      } as never,
    });

    expect(screen.getByRole("radio", { name: /Locked/ })).toBeDisabled();
    expect(screen.getByText(/does not allow this thread's provider or model/)).toBeVisible();
  });
});

describe("moving a busy thread", () => {
  it("defaults to moving after the current turn and sends that choice", async () => {
    const onMove = vi.fn(async () => ({ status: "ok" }) as const);
    open({ busy: true, onMove });

    expect(screen.getByRole("radio", { name: "Move after this turn" })).toBeChecked();
    await userEvent.click(screen.getByRole("radio", { name: /All docs/ }));
    await userEvent.click(screen.getByRole("button", { name: "Move" }));

    expect(onMove).toHaveBeenCalledWith("p-parent", "after-turn");
  });

  it("sends stop-now only when the person picks it", async () => {
    const onMove = vi.fn(async () => ({ status: "ok" }) as const);
    open({ busy: true, onMove });

    await userEvent.click(screen.getByRole("radio", { name: "Stop and move now" }));
    await userEvent.click(screen.getByRole("radio", { name: /All docs/ }));
    await userEvent.click(screen.getByRole("button", { name: "Move" }));

    expect(onMove).toHaveBeenCalledWith("p-parent", "stop-now");
  });

  it("keeps the queued move visible, drops it on Cancel, and shows a refusal on dispatch", async () => {
    let resolveSettled: (outcome: never) => void = () => undefined;
    const cancel = vi.fn(() => resolveSettled({ status: "cancelled" } as never));
    const settled = new Promise((resolve) => {
      resolveSettled = resolve as never;
    });
    const onMove = vi.fn(async () => ({ status: "deferred", settled, cancel }) as never);
    const { onClose } = open({ busy: true, onMove });

    await userEvent.click(screen.getByRole("radio", { name: /All docs/ }));
    await userEvent.click(screen.getByRole("button", { name: "Move" }));
    expect(await screen.findByText(/queued for when this turn finishes/)).toBeVisible();
    expect(screen.getByRole("radio", { name: /All docs/ })).toBeDisabled();

    await userEvent.click(screen.getByRole("button", { name: "Cancel move" }));
    expect(cancel).toHaveBeenCalledOnce();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it("drops the queued move when the dialog is dismissed without cancelling first", async () => {
    const cancel = vi.fn();
    const onMove = vi.fn(
      async () => ({ status: "deferred", settled: new Promise(() => {}), cancel }) as never,
    );
    const { onClose } = open({ busy: true, onMove });

    await userEvent.click(screen.getByRole("radio", { name: /All docs/ }));
    await userEvent.click(screen.getByRole("button", { name: "Move" }));
    expect(await screen.findByText(/queued for when this turn finishes/)).toBeVisible();

    await userEvent.keyboard("{Escape}");
    expect(cancel).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalled();
  });

  it("surfaces the host's refusal when the deferred move dispatches", async () => {
    let resolveSettled: (outcome: never) => void = () => undefined;
    const settled = new Promise((resolve) => {
      resolveSettled = resolve as never;
    });
    const onMove = vi.fn(async () => ({ status: "deferred", settled, cancel: vi.fn() }) as never);
    const { onClose } = open({ busy: true, onMove });

    await userEvent.click(screen.getByRole("radio", { name: /All docs/ }));
    await userEvent.click(screen.getByRole("button", { name: "Move" }));
    resolveSettled({
      status: "refused",
      message: "The thread started another turn; move it when it is idle.",
    } as never);

    expect(await screen.findByRole("alert")).toHaveTextContent(/started another turn/);
    expect(onClose).not.toHaveBeenCalled();
  });
});
