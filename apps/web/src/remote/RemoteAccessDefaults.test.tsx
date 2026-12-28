import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import type { CheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import type { ProjectClient } from "@octant/client-runtime/project-client";
import type { FolderThreadClient } from "@octant/client-runtime/folder-thread-client";
import { decodeProjectSummary } from "@octant/contracts/projects";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chooseSelectFieldOption } from "../test/chooseSelectFieldOption.test-support";
import { RemoteAccessDefaults, RemoteFolderlessGenerationDefaults } from "./RemoteAccessDefaults";

const settings = {
  defaultExecutionPolicy: "approval-gated",
  defaultPermissionPersistence: "current-session",
  version: 4,
  updatedAt: "2026-11-12T10:00:00.000Z",
} as const;

const folderSettings = {
  defaultAccess: "ask-first",
  version: 7,
  updatedAt: "2026-11-12T10:00:00.000Z",
} as const;

const project = decodeProjectSummary({
  id: "80000000-0000-4000-8000-000000000001",
  type: "code",
  name: "Notes",
  lifecycle: "active",
  pinned: false,
  rank: "0/1",
  version: 3,
  createdAt: "2026-10-27T10:00:00.000Z",
  updatedAt: "2026-10-27T10:00:00.000Z",
  binding: { canonicalRoot: "/repositories/notes" },
  bindingRevisionId: "80000000-0000-4000-8000-000000000002",
  codeAccessPersistence: "current-session",
});

function clients() {
  const execute = vi.fn(async () => ({
    kind: "settings-updated" as const,
    settings: { ...settings, defaultExecutionPolicy: "full-access" as const, version: 5 },
  }));
  const executeProject = vi.fn(async () => ({}));
  const executeWork = vi.fn(async () => ({
    kind: "settings-updated" as const,
    settings: { ...folderSettings, defaultAccess: "full-access" as const, version: 8 },
  }));
  return {
    execute,
    executeProject,
    executeWork,
    folderThreadClient: {
      bootstrap: async () => ({ threads: [], runtime: [], settings: folderSettings }),
      execute: executeWork,
    } as unknown as Pick<FolderThreadClient, "bootstrap" | "execute">,
    checkoutThreadClient: {
      bootstrap: async () => ({ settings }),
      execute,
    } as unknown as Pick<CheckoutThreadClient, "bootstrap" | "execute">,
    projectClient: {
      bootstrap: async () => ({ active: [project], archived: [], availability: [], memory: [] }),
      executeProject,
    } as unknown as ProjectClient,
  };
}

beforeEach(() => {
  const stored = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("default modes on a browser the host's own person paired", () => {
  it("sets the default for new threads to Full access after the one-time warning, with no unlock step", async () => {
    const { checkoutThreadClient, projectClient, folderThreadClient, execute } = clients();
    const user = userEvent.setup();
    render(
      <RemoteAccessDefaults
        checkoutThreadClient={checkoutThreadClient}
        connected
        mode="code"
        projectClient={projectClient}
        folderThreadClient={folderThreadClient}
      />,
    );

    const picker = await screen.findByRole("combobox", { name: "Default access for new threads" });
    expect(picker).toHaveTextContent("Ask first");
    await chooseSelectFieldOption(user, picker, "Full access");
    expect(execute).not.toHaveBeenCalled();
    await screen.findByRole("dialog", { name: "Use Full access?" });
    await user.click(screen.getByRole("button", { name: "Use Full access" }));

    await waitFor(() =>
      expect(execute).toHaveBeenCalledWith({
        kind: THREAD_COMMAND.checkout.updateSettings,
        expectedVersion: 4,
        defaultExecutionPolicy: "full-access",
        defaultPermissionPersistence: "current-session",
        defaultAutoApprove: false,
      }),
    );
    await waitFor(() =>
      expect(
        screen.getByRole("combobox", { name: "Default access for new threads" }),
      ).toHaveTextContent("Full access"),
    );
    expect(screen.queryByText(/unlock/i)).toBeNull();
  });

  it("sets a Project's default to Full access after that Project's one-time warning", async () => {
    const { checkoutThreadClient, projectClient, folderThreadClient, executeProject } = clients();
    const user = userEvent.setup();
    render(
      <RemoteAccessDefaults
        checkoutThreadClient={checkoutThreadClient}
        connected
        mode="code"
        projectClient={projectClient}
        folderThreadClient={folderThreadClient}
      />,
    );

    await screen.findByText("Notes");
    await chooseSelectFieldOption(
      user,
      screen.getByRole("combobox", { name: "Default access for this Project" }),
      "Full access",
    );
    await screen.findByRole("dialog", { name: "Use Full access?" });
    await user.click(screen.getByRole("button", { name: "Use Full access" }));

    await waitFor(() =>
      expect(executeProject).toHaveBeenCalledWith({
        kind: "change-code-project-permission-mode",
        projectId: project.id,
        expectedVersion: 3,
        permissionMode: "full-access",
      }),
    );
  });

  it("sets Work's own default to Full access and offers Plan", async () => {
    const { checkoutThreadClient, projectClient, folderThreadClient, executeWork, execute } =
      clients();
    const user = userEvent.setup();
    render(
      <RemoteAccessDefaults
        checkoutThreadClient={checkoutThreadClient}
        connected
        mode="work"
        projectClient={projectClient}
        folderThreadClient={folderThreadClient}
      />,
    );

    const picker = await screen.findByRole("combobox", { name: "Default access for new threads" });
    await waitFor(() => expect(picker).toHaveTextContent("Ask first"));
    await user.click(picker);
    expect(await screen.findByRole("option", { name: "Plan" })).toBeVisible();
    await user.click(await screen.findByRole("option", { name: "Full access" }));
    await user.click(await screen.findByRole("button", { name: "Use Full access" }));

    await waitFor(() =>
      expect(executeWork).toHaveBeenCalledWith({
        kind: THREAD_COMMAND.folder.updateSettings,
        expectedVersion: 7,
        defaultAccess: "full-access",
      }),
    );
    expect(execute).not.toHaveBeenCalled();
  });

  it("holds its controls while the session is stale, when the host would not hear a change", async () => {
    const { checkoutThreadClient, projectClient, folderThreadClient } = clients();
    render(
      <RemoteAccessDefaults
        checkoutThreadClient={checkoutThreadClient}
        connected={false}
        mode="code"
        projectClient={projectClient}
        folderThreadClient={folderThreadClient}
      />,
    );

    expect(
      await screen.findByRole("combobox", { name: "Default access for new threads" }),
    ).toBeDisabled();
  });

  it("offers a checkout Project the standing-permission switches a window offers, and sends each as a Project command", async () => {
    const { checkoutThreadClient, projectClient, folderThreadClient, executeProject } = clients();
    const user = userEvent.setup();
    render(
      <RemoteAccessDefaults
        checkoutThreadClient={checkoutThreadClient}
        connected
        mode="code"
        projectClient={projectClient}
        folderThreadClient={folderThreadClient}
      />,
    );

    // A Project that never set the switch lets agents merge, so it starts on.
    const merge = await screen.findByRole("switch", { name: "Agents may merge" });
    expect(merge).toBeChecked();
    await user.click(merge);
    await waitFor(() =>
      expect(executeProject).toHaveBeenCalledWith({
        kind: "change-code-project-agent-merge",
        projectId: project.id,
        expectedVersion: 3,
        agentMerge: "disabled",
      }),
    );
    // The memory and comment switches read as on until the person turns them off.
    for (const name of [
      "Agents may write Project memory without asking",
      "Agents may comment on pull requests",
    ]) {
      expect(screen.getByRole("switch", { name })).toBeChecked();
    }
    const toolchain = screen.getByRole("switch", { name: "Use the Project's own toolchain" });
    // It starts off, so nothing here may say what on does as if it were done.
    expect(toolchain).not.toBeChecked();
    expect(toolchain).toHaveAccessibleDescription(/^Use the TypeScript this Project installs /);
    expect(merge).toHaveAccessibleDescription(/^Let agents merge /);
    expect(
      screen.getByRole("switch", { name: "Agents may write Project memory without asking" }),
    ).toHaveAccessibleDescription(/^Let agents save .*with Plan access they never save\.$/);
    expect(
      screen.getByRole("switch", { name: "Agents may comment on pull requests" }),
    ).toHaveAccessibleDescription(/^Let agents comment .*with Plan access they never post\.$/);
    expect(screen.queryByRole("switch", { name: /default branch/i })).toBeNull();
  });

  it("holds a Project's other switches until the first change comes back", async () => {
    const { checkoutThreadClient, projectClient, folderThreadClient, executeProject } = clients();
    executeProject.mockImplementation(() => new Promise(() => undefined));
    const user = userEvent.setup();
    render(
      <RemoteAccessDefaults
        checkoutThreadClient={checkoutThreadClient}
        connected
        mode="code"
        projectClient={projectClient}
        folderThreadClient={folderThreadClient}
      />,
    );

    await user.click(await screen.findByRole("switch", { name: "Agents may merge" }));
    await user.click(screen.getByRole("switch", { name: "Agents may comment on pull requests" }));

    expect(executeProject).toHaveBeenCalledTimes(1);
    expect(
      screen.getByRole("switch", { name: "Agents may comment on pull requests" }),
    ).toHaveAttribute("aria-disabled", "true");
  });

  it("holds the standing-permission switches while the session is stale", async () => {
    const { checkoutThreadClient, projectClient, folderThreadClient } = clients();
    render(
      <RemoteAccessDefaults
        checkoutThreadClient={checkoutThreadClient}
        connected={false}
        mode="code"
        projectClient={projectClient}
        folderThreadClient={folderThreadClient}
      />,
    );

    expect(await screen.findByRole("switch", { name: "Agents may merge" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });

  it("preserves the host's configured external editor when changing the default Code mode", async () => {
    const { projectClient, folderThreadClient, execute } = clients();
    const checkoutThreadClient = {
      bootstrap: async () => ({
        settings: { ...settings, externalEditor: { kind: "cursor" as const } },
      }),
      execute,
    } as unknown as Pick<CheckoutThreadClient, "bootstrap" | "execute">;
    const user = userEvent.setup();
    render(
      <RemoteAccessDefaults
        checkoutThreadClient={checkoutThreadClient}
        connected
        mode="code"
        projectClient={projectClient}
        folderThreadClient={folderThreadClient}
      />,
    );

    const picker = await screen.findByRole("combobox", { name: "Default access for new threads" });
    await chooseSelectFieldOption(user, picker, "Auto");
    await waitFor(() =>
      expect(execute).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: THREAD_COMMAND.checkout.updateSettings,
          externalEditor: { kind: "cursor" },
        }),
      ),
    );
  });

  it("offers direct Ask again for retained image and video generation choices and clears them on click", async () => {
    const projectWithChoices = decodeProjectSummary({
      ...project,
      imageGenerationChoice: {
        profileInstanceId: "a3000000-0000-4000-8000-000000000001",
        modelId: "gpt-image-2",
      },
      videoGenerationChoice: {
        profileInstanceId: "a3000000-0000-4000-8000-000000000002",
        modelId: "veo-3",
      },
    });
    const base = clients();
    let current = projectWithChoices;
    const executeProject = vi.fn(async (command: { readonly media?: "image" | "video" }) => {
      const { imageGenerationChoice: _img, videoGenerationChoice: _vid, ...rest } = current;
      current = decodeProjectSummary({
        ...rest,
        ...(command.media !== "video"
          ? current.videoGenerationChoice === undefined
            ? {}
            : { videoGenerationChoice: current.videoGenerationChoice }
          : current.imageGenerationChoice === undefined
            ? {}
            : { imageGenerationChoice: current.imageGenerationChoice }),
        version: current.version + 1,
      });
      return { kind: "project-updated", project: current };
    });
    const projectClient = {
      bootstrap: async () => ({ active: [current], archived: [], availability: [], memory: [] }),
      executeProject,
    } as unknown as ProjectClient;
    const user = userEvent.setup();

    render(
      <RemoteAccessDefaults
        checkoutThreadClient={base.checkoutThreadClient}
        connected
        mode="code"
        projectClient={projectClient}
        folderThreadClient={base.folderThreadClient}
      />,
    );

    const imageSection = await screen.findByRole("region", { name: "Image generation" });
    expect(imageSection).toHaveTextContent("gpt-image-2");
    const videoSection = screen.getByRole("region", { name: "Video generation" });
    expect(videoSection).toHaveTextContent("veo-3");

    // Direct action with no extra confirmation dialog.
    await user.click(imageSection.querySelector("button") as HTMLButtonElement);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(executeProject).toHaveBeenCalledWith({
      kind: "change-project-image-generation-choice",
      projectId: project.id,
      expectedVersion: 3,
    });
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: "Image generation" })).toBeNull(),
    );

    await user.click(videoSection.querySelector("button") as HTMLButtonElement);
    expect(executeProject).toHaveBeenCalledWith({
      kind: "change-project-image-generation-choice",
      projectId: project.id,
      expectedVersion: 4,
      media: "video",
    });
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: "Video generation" })).toBeNull(),
    );
  });

  it("disables Ask again while the session is stale", async () => {
    const projectWithImage = decodeProjectSummary({
      ...project,
      imageGenerationChoice: {
        profileInstanceId: "a3000000-0000-4000-8000-000000000001",
        modelId: "gpt-image-2",
      },
    });
    const base = clients();
    const projectClient = {
      bootstrap: async () => ({
        active: [projectWithImage],
        archived: [],
        availability: [],
        memory: [],
      }),
      executeProject: vi.fn(),
    } as unknown as ProjectClient;

    render(
      <RemoteAccessDefaults
        checkoutThreadClient={base.checkoutThreadClient}
        connected={false}
        mode="code"
        projectClient={projectClient}
        folderThreadClient={base.folderThreadClient}
      />,
    );

    const button = await screen.findByRole("button", { name: "Ask again" });
    expect(button).toBeDisabled();
  });

  it("shows Ask again for a memory Project holding a retained image generation choice and hides when none is kept", async () => {
    const memoryProject = decodeProjectSummary({
      id: "80000000-0000-4000-8000-000000000099",
      type: "chat",
      name: "Research",
      lifecycle: "active",
      pinned: false,
      rank: "0/1",
      version: 2,
      createdAt: "2026-10-27T10:00:00.000Z",
      updatedAt: "2026-10-27T10:00:00.000Z",
      imageGenerationChoice: {
        profileInstanceId: "a3000000-0000-4000-8000-000000000001",
        modelId: "gpt-image-2",
      },
    });
    let current = memoryProject;
    const executeProject = vi.fn(async () => {
      const { imageGenerationChoice: _removed, ...rest } = current;
      current = decodeProjectSummary({ ...rest, version: current.version + 1 });
      return { kind: "project-updated", project: current };
    });
    const projectClient = {
      bootstrap: async () => ({ active: [current], archived: [], availability: [], memory: [] }),
      executeProject,
    } as unknown as ProjectClient;
    const user = userEvent.setup();

    render(<RemoteFolderlessGenerationDefaults connected projectClient={projectClient} />);

    const button = await screen.findByRole("button", { name: "Ask again" });
    await user.click(button);
    expect(executeProject).toHaveBeenCalledWith({
      kind: "change-project-image-generation-choice",
      projectId: memoryProject.id,
      expectedVersion: 2,
    });
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: "Generation choices" })).toBeNull(),
    );
  });
});
