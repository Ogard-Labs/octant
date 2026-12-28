import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { decodeProjectId } from "@octant/contracts";
import { describe, expect, it, vi } from "vitest";
import { chooseSelectFieldOption } from "../test/chooseSelectFieldOption.test-support";
import { CodeProjectCoordinatorStarting } from "./CodeProjectCoordinatorStarting";

const projectId = decodeProjectId("10000000-0000-4000-8000-000000000001");
const otherProjectId = decodeProjectId("10000000-0000-4000-8000-000000000002");

function controller(settings: Record<string, unknown>) {
  const updateSettings = vi.fn(async () => true);
  return {
    updateSettings,
    controller: {
      status: "ready" as const,
      updateSettings,
      bootstrap: {
        settings: {
          defaultExecutionPolicy: "approval-gated",
          defaultPermissionPersistence: "current-session",
          version: 1,
          updatedAt: "2026-11-10T12:00:00.000Z",
          ...settings,
        },
      },
    } as never,
  };
}

describe("CodeProjectCoordinatorStarting", () => {
  it("gives this Project its own Starting workers choice and keeps other Projects' choices", async () => {
    const { controller: code, updateSettings } = controller({
      coordinatorStartingByProject: { [otherProjectId]: "start-without-asking" },
    });
    render(<CodeProjectCoordinatorStarting controller={code} projectId={projectId} />);
    const choice = screen.getByRole("combobox", { name: "Starting workers in this Project" });
    expect(choice).toHaveTextContent("Use Settings (Start without asking)");

    await chooseSelectFieldOption(userEvent.setup(), choice, "Propose for approval");

    expect(updateSettings).toHaveBeenCalledWith({
      defaultExecutionPolicy: "approval-gated",
      defaultPermissionPersistence: "current-session",
      coordinatorStartingByProject: {
        [otherProjectId]: "start-without-asking",
        [projectId]: "propose-for-approval",
      },
    });
  });

  it("keeps the person's external editor when it saves this Project's choice", async () => {
    const externalEditor = { executable: "/usr/local/bin/code", arguments: ["--wait"] };
    const { controller: code, updateSettings } = controller({ externalEditor });
    render(<CodeProjectCoordinatorStarting controller={code} projectId={projectId} />);
    const choice = screen.getByRole("combobox", { name: "Starting workers in this Project" });

    await chooseSelectFieldOption(userEvent.setup(), choice, "Propose for approval");

    expect(updateSettings).toHaveBeenCalledWith(expect.objectContaining({ externalEditor }));
  });

  it("removes this Project's entry when it goes back to Use Settings", async () => {
    const { controller: code, updateSettings } = controller({
      coordinatorStarting: "propose-for-approval",
      coordinatorStartingByProject: { [projectId]: "start-without-asking" },
    });
    render(<CodeProjectCoordinatorStarting controller={code} projectId={projectId} />);
    const choice = screen.getByRole("combobox", { name: "Starting workers in this Project" });
    expect(choice).toHaveTextContent("Start without asking");

    await chooseSelectFieldOption(userEvent.setup(), choice, "Use Settings (Propose for approval)");

    expect(updateSettings).toHaveBeenCalledWith(
      expect.objectContaining({ coordinatorStartingByProject: {} }),
    );
  });

  it("gives this Project its own Automatic worker review and goes back to Settings", async () => {
    const { controller: code, updateSettings } = controller({
      coordinatorAutoReview: true,
      coordinatorAutoReviewByProject: { [otherProjectId]: true, [projectId]: false },
    });
    render(<CodeProjectCoordinatorStarting controller={code} projectId={projectId} />);
    const section = screen.getByRole("region", { name: "Automatic worker review" });
    const choice = within(section).getByRole("combobox", {
      name: "Automatic worker review in this Project",
    });
    expect(choice).toHaveTextContent("Off");

    const user = userEvent.setup();
    await chooseSelectFieldOption(user, choice, "On");
    expect(updateSettings).toHaveBeenLastCalledWith({
      defaultExecutionPolicy: "approval-gated",
      defaultPermissionPersistence: "current-session",
      coordinatorAutoReviewByProject: { [otherProjectId]: true, [projectId]: true },
    });

    await chooseSelectFieldOption(user, choice, "Use Settings (On)");
    expect(updateSettings).toHaveBeenLastCalledWith(
      expect.objectContaining({ coordinatorAutoReviewByProject: { [otherProjectId]: true } }),
    );
  });

  it("says what On does beside a review that is off until chosen", () => {
    render(
      <CodeProjectCoordinatorStarting
        controller={controller({}).controller}
        projectId={projectId}
      />,
    );
    const review = screen.getByRole("region", { name: "Automatic worker review" });
    expect(within(review).getByRole("combobox")).toHaveTextContent("Use Settings (Off)");
    expect(
      within(review).getByText(/^Choose whether a Reviewer checks/),
    ).toHaveAccessibleDescription(/^With On, a Reviewer on another provider checks/);
    expect(review).toHaveTextContent(/With On, a Reviewer on another provider checks/);
    // This window could not read the model roles, so the sentence holds what a review takes.
    expect(review).toHaveTextContent(
      "only when Model roles has a Builder and a model on another provider to use.",
    );
    expect(
      within(review).queryByRole("button", { name: "Choose a Builder first" }),
    ).not.toBeInTheDocument();
  });

  it("says a refused choice under the choice it was made in", async () => {
    const { controller: code, updateSettings } = controller({});
    updateSettings.mockResolvedValue(false);
    render(<CodeProjectCoordinatorStarting controller={code} projectId={projectId} />);
    const review = screen.getByRole("region", { name: "Automatic worker review" });

    await chooseSelectFieldOption(userEvent.setup(), within(review).getByRole("combobox"), "On");

    expect(await within(review).findByText("This choice could not be saved.")).toBeVisible();
    expect(
      within(screen.getByRole("region", { name: "Starting workers" })).getByText(
        "Choose whether coordinators ask before starting workers.",
      ),
    ).toBeVisible();
  });
});
