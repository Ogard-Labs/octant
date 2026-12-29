import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { WorkOverview, type OverviewSectionStatus, type WorkOverviewModel } from "./WorkOverview";

describe("WorkOverview", () => {
  it("renders confined Work sections and excludes Code affordances", () => {
    render(<WorkOverview model={populatedModel()} />);

    expect(screen.getByRole("region", { name: "Project overview" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "Produced by Octant" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "Approvals" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "Versions and recent changes" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "Validation" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "Exports and handoffs" })).toBeVisible();
    expect(screen.getByText("Quarterly notes")).toBeVisible();
    expect(screen.getByText("Approve destructive rename")).toBeVisible();
    expect(screen.getByText("v3 · Quarterly notes")).toBeVisible();
    expect(screen.getByText("DOCX · limited fidelity")).toBeVisible();
    expect(screen.getByText("Exported PDF")).toBeVisible();

    expect(
      screen.queryByText(/Git|worktree|commit|pull request|Monaco|coding test/i),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Open Git|Open terminal|Open PR/i }),
    ).not.toBeInTheDocument();
  });

  it("leads with where the work stands and which dates are due, read from STATUS.md", () => {
    render(
      <WorkOverview
        model={{
          ...populatedModel(),
          status: {
            projectId: "00000000-0000-4000-8000-000000000001" as never,
            hasStatusFile: true,
            lastUpdatedOn: "2026-08-20",
            stale: true,
            currentStatus: "Offer v2 sent, waiting on procurement.",
            followUps: [
              { date: "2026-09-14", text: "Call Dana about scope", state: "due-soon" },
              { date: "2026-10-01", text: "Kick-off if signed", state: "upcoming" },
            ],
            deadlines: [{ date: "2026-09-01", text: "Signed offer was due", state: "overdue" }],
          },
        }}
      />,
    );

    const status = screen.getByRole("region", { name: "Status" });
    expect(within(status).getByText("Last updated 2026-08-20 · stale")).toBeVisible();
    expect(within(status).getByText("Offer v2 sent, waiting on procurement.")).toBeVisible();
    const due = within(status).getByRole("status");
    expect(within(due).getByText("Signed offer was due")).toBeVisible();
    expect(within(due).getByText("2026-09-01 · overdue")).toBeVisible();
    expect(within(due).getByText("2026-09-14 · due soon")).toBeVisible();
    expect(within(due).queryByText("Kick-off if signed")).not.toBeInTheDocument();
    expect(within(status).getByText("Kick-off if signed")).toBeVisible();
  });

  it("says when a Project has no STATUS.md yet instead of showing an empty card", () => {
    render(
      <WorkOverview
        model={{
          ...emptyModel(),
          status: {
            projectId: "00000000-0000-4000-8000-000000000001" as never,
            hasStatusFile: false,
            stale: true,
            followUps: [],
            deadlines: [],
          },
        }}
      />,
    );
    expect(screen.getByText(/No STATUS.md yet/)).toBeVisible();
  });

  it("keeps section states independent so one failure does not blank others", () => {
    const model: WorkOverviewModel = {
      ...populatedModel(),
      approvals: { status: "failure", message: "Approvals could not be loaded." },
      versions: { status: "stale", message: "Versions may be out of date.", items: [] },
      exports: { status: "unauthorized", message: "Export history is unauthorized." },
    };

    render(<WorkOverview model={model} />);

    const approvals = screen.getByRole("region", { name: "Approvals" });
    expect(within(approvals).getByRole("alert")).toHaveTextContent(
      "Approvals could not be loaded.",
    );
    expect(screen.getByText("Quarterly notes")).toBeVisible();

    const versions = screen.getByRole("region", { name: "Versions and recent changes" });
    expect(within(versions).getByRole("status")).toHaveTextContent("Versions may be out of date.");

    const exports = screen.getByRole("region", { name: "Exports and handoffs" });
    expect(within(exports).getByRole("alert")).toHaveTextContent("Export history is unauthorized.");
  });

  it.each([
    ["unauthorized", "Recent files are unauthorized."],
    ["stale", "Recent files may be out of date."],
    ["failure", "Recent files could not be loaded."],
  ] as const satisfies ReadonlyArray<readonly [OverviewSectionStatus, string]>)(
    "renders the %s state for a section",
    (status, message) => {
      const model: WorkOverviewModel = {
        ...emptyModel(),
        filesAndArtifacts: { status, message, items: [] },
      };
      render(<WorkOverview model={model} />);
      const section = screen.getByRole("region", { name: "Produced by Octant" });
      const role = status === "stale" ? "status" : "alert";
      expect(within(section).getByRole(role)).toHaveTextContent(message);
    },
  );

  it.each(["loading", "empty", "unavailable"] as const)(
    "leaves out a section that is %s",
    (status) => {
      render(
        <WorkOverview
          model={{ ...emptyModel(), filesAndArtifacts: { status, message: "Nothing.", items: [] } }}
        />,
      );
      expect(screen.queryByRole("heading", { name: "Produced by Octant" })).toBeNull();
    },
  );

  it("says nothing about a folder Project that holds nothing yet", () => {
    render(<WorkOverview model={emptyModel()} />);
    expect(screen.queryByRole("heading")).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("keeps research folded until it is asked for", async () => {
    render(<WorkOverview model={emptyModel()} research={<p>The research panel</p>} />);
    expect(screen.queryByText("The research panel")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: /Research/ }));
    expect(screen.getByText("The research panel")).toBeVisible();
  });
});

function populatedModel(): WorkOverviewModel {
  return {
    folder: {
      status: "ready",
      items: [{ id: "folder:offers", label: "offers", detail: "Folder" }],
    },
    filesAndArtifacts: {
      status: "ready",
      items: [{ id: "artifact-1", label: "Quarterly notes", detail: "DOCX" }],
    },
    approvals: {
      status: "ready",
      items: [{ id: "approval-1", label: "Approve destructive rename", detail: "Waiting" }],
    },
    versions: {
      status: "ready",
      items: [{ id: "version-1", label: "v3 · Quarterly notes", detail: "Revised" }],
    },
    validation: {
      status: "ready",
      items: [
        { id: "validation-1", label: "DOCX · limited fidelity", detail: "Honest capability" },
      ],
    },
    exports: {
      status: "ready",
      items: [{ id: "export-1", label: "Exported PDF", detail: "External handoff" }],
    },
  };
}

function emptyModel(): WorkOverviewModel {
  return {
    folder: { status: "empty", message: "The folder is empty.", items: [] },
    filesAndArtifacts: {
      status: "empty",
      message: "No recent files or artifacts in this Project yet.",
      items: [],
    },
    approvals: { status: "empty", message: "No pending approvals.", items: [] },
    versions: { status: "empty", message: "No versions recorded yet.", items: [] },
    validation: {
      status: "empty",
      message: "No validation status for this Project yet.",
      items: [],
    },
    exports: { status: "empty", message: "No exports or handoffs recorded.", items: [] },
  };
}
