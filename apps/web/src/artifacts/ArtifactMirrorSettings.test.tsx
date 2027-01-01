import type {
  ArtifactMirrorProjectStatus,
  ArtifactMirrorSettings as MirrorSettings,
} from "@octant/contracts/artifact-mirror";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ArtifactMirrorSettings } from "./ArtifactMirrorSettings";

function settings(overrides: Partial<MirrorSettings> = {}): MirrorSettings {
  return {
    kind: "artifact-mirror-settings",
    fallback: { kind: "internal-only" },
    overrides: [],
    autoCommit: false,
    version: 1,
    updatedAt: "2026-08-18T10:00:00.000Z",
    ...overrides,
  } as MirrorSettings;
}

describe("choosing whether artifacts become files", () => {
  it("shows no selected destination or pending changes before settings arrive", () => {
    render(
      <ArtifactMirrorSettings
        busy={false}
        defaultOpen
        onChangeAutoCommit={vi.fn()}
        onChangeDestination={vi.fn()}
        onChooseFolderAgain={vi.fn()}
        projects={[]}
        settings={undefined}
      />,
    );
    expect(screen.queryByText("Changes not applied")).toBeNull();
    expect(screen.queryByText("Current destination")).toBeNull();
    expect(screen.queryByRole("button", { pressed: true })).toBeNull();
    expect(screen.getByRole("button", { name: "Apply destination" })).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Hide file mirroring settings" }).parentElement,
    ).not.toHaveTextContent("Keep artifacts in Octant only");
  });

  it("keeps a draft for the version being edited and follows later host choices", async () => {
    const user = userEvent.setup();
    const change = vi.fn();
    const mirror = (value: MirrorSettings) => (
      <ArtifactMirrorSettings
        busy={false}
        onChangeAutoCommit={vi.fn()}
        onChangeDestination={change}
        onChooseFolderAgain={vi.fn()}
        projects={[]}
        settings={value}
      />
    );
    const { rerender } = render(mirror(settings()));
    await user.click(screen.getByRole("button", { name: "Configure file mirroring" }));
    await user.click(screen.getByText("Mirror to a folder"));
    await user.type(screen.getByLabelText("Folder"), "/reports");
    rerender(mirror(settings()));
    expect(screen.getByLabelText("Folder")).toHaveValue("/reports");
    expect(change).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Apply destination" }));
    const folderAt = (version: number, canonicalRoot: string) =>
      settings({
        version: version as MirrorSettings["version"],
        fallback: { kind: "global-folder", canonicalRoot },
      });
    rerender(mirror(folderAt(2, "/reports")));
    expect(screen.getByText("Current destination")).toBeVisible();
    rerender(mirror(folderAt(3, "/updated")));
    expect(screen.getByLabelText("Folder")).toHaveValue("/updated");
    expect(screen.getByRole("button", { name: "Apply destination" })).toBeDisabled();
    rerender(mirror(settings({ version: 4 as MirrorSettings["version"] })));
    expect(screen.queryByLabelText("Folder")).toBeNull();
    expect(screen.getByText("Current destination")).toBeVisible();
    expect(change).toHaveBeenCalledTimes(1);
  });

  it("applies a typed folder only on request and leaves the stored choice visible until acknowledged", async () => {
    const user = userEvent.setup();
    const change = vi.fn();
    render(
      <ArtifactMirrorSettings
        busy={false}
        defaultOpen
        onChangeAutoCommit={vi.fn()}
        onChangeDestination={change}
        onChooseFolderAgain={vi.fn()}
        projects={[]}
        settings={settings()}
      />,
    );
    await user.click(screen.getByText("Mirror to a folder"));
    await user.type(screen.getByLabelText("Folder"), "/Users/ada/Documents");
    expect(change).not.toHaveBeenCalled();
    expect(
      screen.getByRole("button", { name: "Hide file mirroring settings" }).parentElement,
    ).toHaveTextContent("Keep artifacts in Octant only");
    await user.click(screen.getByRole("button", { name: "Apply destination" }));
    expect(change).toHaveBeenCalledWith({
      kind: "global-folder",
      canonicalRoot: "/Users/ada/Documents",
    });
    expect(screen.getByText("Changes not applied")).toBeVisible();
  });

  it("keeps mirroring secondary until the user opens it", async () => {
    const user = userEvent.setup();
    render(
      <ArtifactMirrorSettings
        busy={false}
        onChangeAutoCommit={vi.fn()}
        onChangeDestination={vi.fn()}
        onChooseFolderAgain={vi.fn()}
        projects={[]}
        settings={settings()}
      />,
    );

    const toggle = screen.getByRole("button", { name: "Configure file mirroring" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText(/deleting one does not delete the artifact/i)).toBeNull();
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText(/deleting one does not delete the artifact/i)).toBeVisible();
  });

  it("says the folder is a copy rather than the artifact", () => {
    render(
      <ArtifactMirrorSettings
        busy={false}
        defaultOpen
        onChangeAutoCommit={vi.fn()}
        onChangeDestination={vi.fn()}
        onChooseFolderAgain={vi.fn()}
        projects={[]}
        settings={settings()}
      />,
    );

    expect(screen.getByText(/deleting one does not delete the artifact/i)).toBeTruthy();
  });

  it("offers auto-commit only after the host acknowledges the repository destination", async () => {
    const user = userEvent.setup();
    const change = vi.fn();
    const { rerender } = render(
      <ArtifactMirrorSettings
        busy={false}
        defaultOpen
        onChangeAutoCommit={vi.fn()}
        onChangeDestination={change}
        onChooseFolderAgain={vi.fn()}
        projects={[]}
        settings={settings()}
      />,
    );

    expect(screen.getByRole("checkbox")).toHaveProperty("disabled", true);
    await user.click(screen.getByRole("button", { name: /^Mirror into the Project/ }));
    expect(screen.getByLabelText("Folder inside the repository")).toHaveValue("docs/artifacts");
    expect(change).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Apply destination" }));
    expect(change).toHaveBeenCalledWith({
      kind: "project-repository",
      relativeDirectory: "docs/artifacts",
    });
    expect(screen.getByRole("checkbox")).toBeDisabled();

    rerender(
      <ArtifactMirrorSettings
        busy={false}
        defaultOpen
        onChangeAutoCommit={vi.fn()}
        onChangeDestination={vi.fn()}
        onChooseFolderAgain={vi.fn()}
        projects={[]}
        settings={settings({
          fallback: { kind: "project-repository", relativeDirectory: "docs/artifacts" as never },
        })}
      />,
    );

    expect(screen.getByRole("checkbox")).toHaveProperty("disabled", false);
  });

  it("asks for auto-commit without claiming anything is pushed", async () => {
    const onChangeAutoCommit = vi.fn();
    render(
      <ArtifactMirrorSettings
        busy={false}
        defaultOpen
        onChangeAutoCommit={onChangeAutoCommit}
        onChangeDestination={vi.fn()}
        onChooseFolderAgain={vi.fn()}
        projects={[]}
        settings={settings({
          fallback: { kind: "project-repository", relativeDirectory: "docs/artifacts" as never },
        })}
      />,
    );

    await userEvent.click(screen.getByRole("checkbox"));

    expect(onChangeAutoCommit).toHaveBeenCalledWith(true);
    expect(screen.getByText(/never\s+pushes/i)).toBeTruthy();
  });

  it("sends the folder tier with its folder, and nothing before", async () => {
    const user = userEvent.setup();
    const onChangeDestination = vi.fn();
    render(
      <ArtifactMirrorSettings
        busy={false}
        defaultOpen
        onChangeAutoCommit={vi.fn()}
        onChangeDestination={onChangeDestination}
        onChooseFolderAgain={vi.fn()}
        projects={[]}
        settings={settings()}
      />,
    );

    await user.click(screen.getByRole("button", { name: /^Mirror to a folder/ }));
    expect(onChangeDestination).not.toHaveBeenCalled();
    await user.type(screen.getByLabelText("Folder"), "/Users/ada/Artifacts");
    await user.keyboard("{Enter}");

    expect(onChangeDestination).toHaveBeenCalledWith({
      kind: "global-folder",
      canonicalRoot: "/Users/ada/Artifacts",
    });
  });

  it("shows which Project stopped mirroring and why, and asks for the folder again", async () => {
    const user = userEvent.setup();
    const onChooseFolderAgain = vi.fn();
    const refused = {
      projectId: "20000000-0000-4000-8000-000000000001",
      projectName: "Storefront",
      source: "project",
      destination: { kind: "global-folder", canonicalRoot: "/Users/ada/Artifacts" },
      outcome: "refused",
      reason: "destination-unavailable",
      detail: "The folder this Project mirrors to could not be read.",
      observedAt: "2026-08-18T10:00:00.000Z",
    } as ArtifactMirrorProjectStatus;
    const written = {
      ...refused,
      projectId: "20000000-0000-4000-8000-000000000002",
      projectName: "Docs site",
      outcome: "written",
    } as ArtifactMirrorProjectStatus;
    render(
      <ArtifactMirrorSettings
        busy={false}
        onChangeAutoCommit={vi.fn()}
        onChangeDestination={vi.fn()}
        onChooseFolderAgain={onChooseFolderAgain}
        projects={[refused, written]}
        settings={settings()}
      />,
    );

    // Visible without opening the collapsed settings.
    const list = screen.getByRole("list", { name: "Projects not being mirrored" });
    expect(list).toHaveTextContent("Storefront");
    expect(list).toHaveTextContent("The folder this Project mirrors to could not be read.");
    expect(list).toHaveTextContent("/Users/ada/Artifacts");
    expect(list).not.toHaveTextContent("Docs site");

    await user.click(screen.getByRole("button", { name: "Choose the folder again" }));
    await user.type(screen.getByLabelText("Folder for Storefront"), "/Users/ada/Mirror");
    await user.click(screen.getByRole("button", { name: "Use this folder" }));

    expect(onChooseFolderAgain).toHaveBeenCalledWith(refused, "/Users/ada/Mirror");
  });
});
