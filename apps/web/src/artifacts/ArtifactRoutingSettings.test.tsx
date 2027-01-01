import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi } from "vitest";
import type { ArtifactRoutingView, ArtifactRoutingCommand } from "@octant/contracts/artifact-rules";
import { DEFAULT_THEME_SETTINGS } from "@octant/contracts/theme";
import { ThemeSettingsProvider } from "../theme/ThemeSettingsProvider";
import { formatDateTime } from "../theme/timestampFormat";
import { ArtifactRoutingSettings } from "./ArtifactRoutingSettings";

const view: ArtifactRoutingView = {
  version: 0,
  artifacts: [],
  rules: [],
  destinations: [
    { id: "one", generation: 1, name: "Jottacloud Sync" },
    { id: "two", generation: 1, name: "Offline" },
  ],
  projects: [],
  receipts: [],
};
const button = (name: string) => screen.findByRole("button", { name });

describe("artifact routing settings", () => {
  it("updates recent save times when the clock preference changes", async () => {
    const at = new Date(2026, 10, 19, 15, 7, 27).toISOString();
    const client = vi.fn(async (): Promise<ArtifactRoutingView> => ({
      ...view,
      receipts: [
        { id: "saved", destination: "one", source: "doc", sequence: 1, status: "saved-local", at },
      ],
    }));
    const settings = (
      <ArtifactRoutingSettings
        client={client}
        serverUrl="http://localhost"
        windowCapability="test"
      />
    );
    const withClock = (timestampFormat: "12h" | "24h") => (
      <ThemeSettingsProvider settings={{ ...DEFAULT_THEME_SETTINGS, timestampFormat }}>
        {settings}
      </ThemeSettingsProvider>
    );
    const { rerender } = render(withClock("24h"));
    await userEvent.click(await screen.findByText("Recent saves"));
    const row = screen.getByText(/Saved locally/);
    const options = { dateStyle: "medium", timeStyle: "short" } as const;
    expect(row).toHaveTextContent(formatDateTime(at, options, "24h"));
    rerender(withClock("12h"));
    expect(row).toHaveTextContent(formatDateTime(at, options, "12h"));
  });

  it("starts off and binds grouping, extra copies and the unfiled choice to a review", async () => {
    const user = userEvent.setup();
    const client = vi.fn(async (command?: ArtifactRoutingCommand) => {
      if (command?.kind === "review")
        return {
          ...view,
          review: {
            id: "approval",
            paths: ["Jottacloud Sync / octant/artifacts/documents/Report.docx"],
            warnings: ["Others may have access."],
          },
        };
      return view;
    });
    render(
      <ArtifactRoutingSettings
        client={client}
        serverUrl="http://localhost"
        windowCapability="test"
      />,
    );
    await user.click(await button("Add rule"));
    const toggle = await screen.findByRole("checkbox", { name: /Enable saves/ });
    expect(toggle).not.toBeChecked();
    await user.click(toggle);
    await user.click(screen.getByRole("checkbox", { name: "Include threads without a Project" }));
    expect(screen.getByLabelText("Subfolders")).toHaveValue("octant/artifacts/{type}");
    await user.click(await button("Add extra copy"));
    await user.click(await button("Review rule"));
    expect(await screen.findByText(/octant\/artifacts\/documents\/Report.docx/)).toBeVisible();
    expect(client.mock.calls.at(-1)?.[0]).toMatchObject({
      kind: "review",
      rule: {
        enabled: true,
        includeUnfiled: true,
        targets: [
          { id: "one", cadence: "versioned" },
          { id: "two", cadence: "versioned" },
        ],
      },
    });
    await user.click(await button("Save rule"));
    await waitFor(() =>
      expect(client.mock.calls.at(-1)?.[0]).toEqual({
        kind: "confirm",
        version: 0,
        id: "approval",
      }),
    );
  });
  it("leaves settings intact on refusal and makes no change on dismissal", async () => {
    const user = userEvent.setup();
    const client = vi.fn(async (command?: ArtifactRoutingCommand) => {
      if (command) throw new Error("Choose a different folder.");
      return view;
    });
    render(
      <ArtifactRoutingSettings
        client={client}
        serverUrl="http://localhost"
        windowCapability="test"
      />,
    );
    await user.click(await button("Add rule"));
    await user.click(await button("Review rule"));
    expect(await screen.findByText("Choose a different folder.")).toBeVisible();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(client).toHaveBeenCalledTimes(2);
  });
  it("keeps the scope fixed while editing an existing rule", async () => {
    const user = userEvent.setup();
    const client = vi.fn(async (): Promise<ArtifactRoutingView> => ({
      ...view,
      rules: [
        {
          enabled: false,
          includeUnfiled: false,
          keepMirror: true,
          targets: [{ id: "one", generation: 1, format: "auto", cadence: "manual", layout: "" }],
        },
      ],
    }));
    render(
      <ArtifactRoutingSettings
        client={client}
        serverUrl="http://localhost"
        windowCapability="test"
      />,
    );
    await user.click(await button("Edit"));
    for (const name of ["Artifact", "Project", "Artifact type"])
      expect(screen.getByLabelText(name)).toBeDisabled();
    await user.keyboard("{Escape}");
    await user.click(await button("Add rule"));
    expect(screen.getByLabelText("Artifact type")).toBeEnabled();
  });
});
