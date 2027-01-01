import { SettingsDisplayMaskContext } from "../privacy/displayMask";
import { AggregateId } from "@octant/contracts/events";
import type {
  ServerProject,
  ServerProjectsCommand,
  ServerProjectsCommandResult,
  ServerProjectsView,
} from "@octant/contracts/server-projects";
import type { ShieldServer } from "@octant/contracts/shield-servers";
import type {
  CloudMachine,
  CloudMachinesCommand,
  CloudMachinesCommandResult,
  CloudMachinesView,
} from "@octant/contracts/cloud-machines";
import {
  decodeAggregateVersion,
  decodeProjectId,
  decodeProjectActionId,
  decodeProjectTerminalResult,
  type ProjectId,
} from "@octant/contracts";
import { ServerProject as ServerProjectSchema } from "@octant/contracts/server-projects";
import { Schema } from "effect";
import type { ProjectTerminalClient } from "@octant/client-runtime/project-terminal-client";
import { cleanup, render, screen, within, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { describe, expect, it, vi } from "vitest";
import { harnessControl } from "./harness/harness.test-support";
import type { OctantHarnessControl } from "./harness/harnessPage";
import { ServerAccess, ServerProjectsSettings } from "./ServerProjectsSettings";
import { ServerNumbersContext } from "./useServerPicker";

const WEB: ShieldServer = {
  serverId: "5e7e0000-0000-4000-8000-000000000001" as ShieldServer["serverId"],
  alias: "web-1",
  user: "deploy",
  profile: "operate",
  deployCommands: [],
};

const SITE: ServerProject = {
  id: "11111111-1111-4111-8111-111111111111" as ServerProject["id"],
  name: "Website",
  serverId: WEB.serverId,
  folder: "/srv/website",
  boundAt: "2026-11-01T12:00:00.000Z" as ServerProject["boundAt"],
};
/** The registry and the server Projects as Computers & devices draws them, one over the other. */
function ServerAccessPage(props: Omit<ComponentProps<typeof ServerAccess>, "children">) {
  return (
    <ServerAccess {...props}>
      {({ frame, projects, rows, setup, state }) => (
        <>
          {frame(
            <>
              {state}
              {rows("Server")}
              {setup}
            </>,
          )}
          {projects}
        </>
      )}
    </ServerAccess>
  );
}
const TEST_ACTION = {
  id: decodeProjectActionId("93000000-0000-4000-8000-000000000001"),
  name: "Test",
  command: "bun run test",
  directory: ".",
};

function setup(options: {
  readonly initial?: ServerProjectsView;
  readonly read?: () => ServerProjectsView;
  readonly servers?: ReadonlyArray<ShieldServer>;
  readonly answer?: (command: ServerProjectsCommand) => ServerProjectsCommandResult;
  readonly terminalClient?: ProjectTerminalClient;
  readonly checkoutProjectId?: ProjectId;
  readonly folderProjectId?: ProjectId;
  readonly workStrict?: boolean;
  readonly onOpenServerProject?: (project: ServerProject) => void;
  readonly harness?: OctantHarnessControl;
}) {
  const initial = options.initial ?? { projects: [SITE] };
  const read = vi.fn(async () => options.read?.() ?? initial);
  const command = vi.fn(
    async (sent: ServerProjectsCommand): Promise<ServerProjectsCommandResult> =>
      options.answer?.(sent) ?? { kind: "server-projects-updated", view: initial },
  );
  const servers = {
    read: vi.fn(async () => ({
      servers: options.servers ?? [WEB],
      sshAgent: "available" as const,
    })),
  };
  const user = userEvent.setup();
  const page = (harness = options.harness) => (
    <ServerProjectsSettings
      client={{ read, command }}
      harness={harness}
      servers={servers}
      {...(options.terminalClient === undefined ? {} : { terminalClient: options.terminalClient })}
      {...(options.checkoutProjectId === undefined
        ? {}
        : { checkoutProjectId: options.checkoutProjectId })}
      {...(options.folderProjectId === undefined
        ? {}
        : { folderProjectId: options.folderProjectId })}
      {...(options.workStrict === undefined ? {} : { workStrict: options.workStrict })}
      {...(options.onOpenServerProject === undefined
        ? {}
        : { onOpenServerProject: options.onOpenServerProject })}
    />
  );
  const view = render(page());
  return { command, user, harness: (next: OctantHarnessControl) => view.rerender(page(next)) };
}

describe("ServerProjectsSettings", () => {
  it.each([
    { enabled: false, bound: true, strict: false, shown: true },
    { enabled: false, bound: true, strict: true, shown: false },
    { enabled: true, bound: true, strict: true, shown: true },
    { enabled: false, bound: false, strict: false, shown: false },
    { enabled: true, bound: false, strict: true, shown: false },
  ])(
    "a server folder Project's terminal is offered with Developer tools off, and under Strict only with it on (%j)",
    async ({ enabled, bound, strict, shown }) => {
      const work = Schema.decodeUnknownSync(ServerProjectSchema)({
        ...SITE,
        mode: "work",
        developerTools: {
          enabled,
          changedAt: SITE.boundAt,
          changedBy: { kind: "local-user", actorId: "11111111-1111-4111-8111-111111111111" },
        },
      });
      const execute = vi.fn(async () => {
        throw Error("No launch without a person action");
      });
      setup({
        initial: { projects: [work] },
        ...(bound ? { folderProjectId: work.id } : {}),
        workStrict: strict,
        terminalClient: { execute },
      });
      await screen.findByText("Website");
      expect(screen.queryByRole("button", { name: "Open terminal" }) !== null).toBe(shown);
      expect(execute).not.toHaveBeenCalled();
    },
  );
  it.each([undefined, decodeProjectId("11111111-1111-4111-8111-222222222222")])(
    "offers an explicit Project open before requesting actions outside the window binding",
    async (checkoutProjectId) => {
      const execute = vi.fn(async () => {
        throw Error("This window cannot read that Project's action files.");
      });
      const onOpenServerProject = vi.fn();
      const { user } = setup({
        initial: {
          projects: [
            {
              ...SITE,
              actions: [TEST_ACTION],
            },
          ],
        },
        terminalClient: { execute },
        ...(checkoutProjectId === undefined ? {} : { checkoutProjectId }),
        onOpenServerProject,
      });
      await screen.findByRole("button", { name: "Actions" });
      expect(screen.queryByRole("button", { name: "Run Test" })).toBeNull();
      await user.click(screen.getByRole("button", { name: "Actions" }));
      expect(screen.getByRole("textbox", { name: "Action command" })).toHaveValue("bun run test");
      expect(execute).not.toHaveBeenCalled();
      await user.click(screen.getByRole("button", { name: "Open Website" }));
      expect(onOpenServerProject).toHaveBeenCalledWith(expect.objectContaining({ id: SITE.id }));
      expect(execute).not.toHaveBeenCalled();
    },
  );
  it("requests review without starting an action in the window's bound Project", async () => {
    const execute = vi.fn(async () =>
      decodeProjectTerminalResult({
        kind: "project-action-preview",
        projectId: SITE.id,
        projectVersion: 0,
        action: {
          actionId: TEST_ACTION.id,
          name: TEST_ACTION.name,
          folder: SITE.folder,
          branch: "main",
        },
      }),
    );
    const { user } = setup({
      initial: { projects: [{ ...SITE, actions: [TEST_ACTION] }] },
      checkoutProjectId: SITE.id,
      terminalClient: { execute },
    });
    await user.click(await screen.findByRole("button", { name: "Run Test" }));
    expect(await screen.findByRole("button", { name: "Run action" })).toBeEnabled();
    expect(execute).toHaveBeenCalledExactlyOnceWith({
      kind: "preview-action",
      projectId: SITE.id,
      actionId: TEST_ACTION.id,
    });
  });
  it("uses the Work binding rather than the Code binding for Work action reads and review", async () => {
    const project = Schema.decodeUnknownSync(ServerProjectSchema)({
      ...SITE,
      mode: "work",
      actions: [TEST_ACTION],
      developerTools: {
        enabled: true,
        changedBy: { kind: "local-user", actorId: "22222222-2222-4222-8222-222222222222" },
        changedAt: "2026-11-07T10:00:00.000Z",
      },
    });
    const execute = vi.fn(async () =>
      decodeProjectTerminalResult({
        kind: "project-action-preview",
        projectId: SITE.id,
        projectVersion: 0,
        action: {
          actionId: TEST_ACTION.id,
          name: TEST_ACTION.name,
          folder: SITE.folder,
          branch: "main",
        },
      }),
    );
    const { user } = setup({
      initial: { projects: [project] },
      checkoutProjectId: decodeProjectId("11111111-1111-4111-8111-222222222222"),
      folderProjectId: SITE.id,
      terminalClient: { execute },
    });
    await user.click(await screen.findByRole("button", { name: "Run Test" }));
    expect(await screen.findByRole("button", { name: "Run action" })).toBeEnabled();
    expect(execute).toHaveBeenCalledExactlyOnceWith({
      kind: "preview-action",
      projectId: SITE.id,
      actionId: TEST_ACTION.id,
    });
  });
  it("shows a binding refusal after the Project whose action editor was open is removed", async () => {
    const { user } = setup({
      answer: (command) =>
        command.kind === "remove-server-project"
          ? { kind: "server-projects-updated", view: { projects: [] } }
          : {
              kind: "server-projects-refused",
              reason: "folder-not-found",
              message: "That folder is missing on the server.",
            },
    });
    await user.click(await screen.findByRole("button", { name: "Actions" }));
    await user.click(screen.getByRole("button", { name: "Remove Website" }));
    expect(await screen.findByText("No Project uses a folder on a server yet.")).toBeVisible();
    await user.click(
      screen.getByText("Use a folder on a server as a Project", { selector: ".setfold__title" }),
    );
    const form = screen.getByRole("form", { name: "Use a folder on a server as a Project" });
    await user.type(within(form).getByLabelText("Project name"), "Replacement");
    await user.type(within(form).getByLabelText("Folder on the server"), "/srv/missing");
    await user.click(within(form).getByRole("button", { name: "Bind folder" }));
    expect(await screen.findByText("That folder is missing on the server.")).toBeVisible();
  });
  it("shows the removal notice naming the remote folder when removing a Project whose server is unreachable", async () => {
    const notice =
      "Removed Website, but web-1 could not be reached to delete attached files left in ~/.octant/thread-attachments/thread-1/. You can remove that folder on the server when it is reachable.";
    const { user } = setup({
      answer: (command) =>
        command.kind === "remove-server-project"
          ? { kind: "server-projects-updated", view: { projects: [] }, notice }
          : { kind: "server-projects-updated", view: { projects: [] } },
    });
    await user.click(await screen.findByRole("button", { name: "Remove Website" }));
    expect(await screen.findByText(notice)).toBeVisible();
  });
  it("reveals a server folder Project's saved actions only after its presentation switch is chosen", async () => {
    const project = { ...SITE, mode: "work" as const };
    const { user, command } = setup({
      initial: { projects: [project] },
      answer: (sent) => ({
        kind: "server-projects-updated",
        view: {
          projects: [
            Schema.decodeUnknownSync(ServerProjectSchema)({
              ...project,
              developerTools: {
                enabled: sent.kind === "set-server-work-developer-tools" && sent.enabled,
                changedBy: { kind: "local-user", actorId: "22222222-2222-4222-8222-222222222222" },
                changedAt: "2026-11-07T10:00:00.000Z",
              },
            }),
          ],
        },
      }),
    });
    const toggle = await screen.findByRole("switch", { name: "Show developer tools for Website" });
    expect(toggle).not.toBeChecked();
    expect(screen.queryByRole("button", { name: "Actions" })).toBeNull();
    await user.click(toggle);
    expect(command).toHaveBeenCalledExactlyOnceWith({
      kind: "set-server-work-developer-tools",
      projectId: SITE.id,
      enabled: true,
    });
    expect(await screen.findByRole("button", { name: "Actions" })).toBeVisible();
    expect(
      screen.getByText(/Show saved actions, and under Strict your Project terminal/),
    ).toBeVisible();
  });
  it("retains a refused action draft until the person reloads the current saved list", async () => {
    let current: ServerProjectsView = { projects: [SITE] };
    const { user } = setup({
      read: () => current,
      answer: () => {
        current = {
          projects: [{ ...SITE, actionsVersion: decodeAggregateVersion(1), actions: [] }],
        };
        return {
          kind: "server-projects-refused",
          reason: "actions-changed",
          message: "Review the current actions.",
        };
      },
    });
    await user.click(await screen.findByRole("button", { name: "Actions" }));
    await user.click(screen.getByRole("button", { name: "Add action" }));
    await user.type(screen.getByRole("textbox", { name: "Action name" }), "Test");
    await user.type(screen.getByRole("textbox", { name: "Action command" }), "npm test");
    await user.click(screen.getByRole("button", { name: "Save actions" }));
    expect(await screen.findByText("Review the current actions.")).toBeVisible();
    expect(screen.getByRole("textbox", { name: "Action command" })).toHaveValue("npm test");
    await user.click(screen.getByRole("button", { name: "Reload current actions" }));
    await waitFor(() =>
      expect(screen.queryByRole("textbox", { name: "Action command" })).toBeNull(),
    );
  });
  it("saves only explicitly accepted remote suggestions at the reviewed action version", async () => {
    const execute = vi.fn(async () => ({
      kind: "project-action-suggestions" as const,
      projectId: SITE.id,
      suggestions: [
        { name: "Test", command: "bun run test", directory: ".", source: "package.json" as const },
      ],
    }));
    const { user, command } = setup({ terminalClient: { execute }, checkoutProjectId: SITE.id });
    await user.click(await screen.findByRole("button", { name: "Actions" }));
    const suggestion = await screen.findByRole("button", { name: /bun run test/ });
    expect(command).not.toHaveBeenCalled();
    await user.click(suggestion);
    expect(command).not.toHaveBeenCalled();
    expect(screen.queryByRole("checkbox")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Save actions" }));
    expect(command).toHaveBeenCalledWith({
      kind: "set-server-project-actions",
      projectId: SITE.id,
      expectedVersion: 0,
      actions: [{ id: expect.any(String), name: "Test", command: "bun run test", directory: "." }],
    });
    expect(execute).toHaveBeenCalledWith(
      { kind: "suggest-actions", projectId: SITE.id },
      expect.any(AbortSignal),
    );
  });
  it("lists each server Project with the server and folder it is on", async () => {
    setup({});

    const list = await screen.findByRole("list", { name: "Server Projects" });
    expect(within(list).getByText("Website")).toBeVisible();
    expect(within(list).getByText("General threads · web-1:/srv/website")).toBeVisible();
  });

  it("uses the registry's server numbers even when its Project overrides occupy other numbers", async () => {
    const user = userEvent.setup();
    const db = {
      ...WEB,
      alias: "db-1",
      serverId: AggregateId.make("5e7e0000-0000-4000-8000-000000000002"),
    };
    const servers = {
      read: vi.fn(async () => ({ servers: [db, WEB], sshAgent: "available" as const })),
    };
    const numbers = new Map([
      [WEB.serverId, 1],
      [db.serverId, 3],
    ]);
    const client = { read: vi.fn(async () => ({ projects: [SITE] })), command: vi.fn() };
    const pane = (enabled: boolean) => (
      <SettingsDisplayMaskContext value={{ enabled }}>
        <ServerNumbersContext value={numbers}>
          <ServerProjectsSettings client={client} servers={servers} />
        </ServerNumbersContext>
      </SettingsDisplayMaskContext>
    );
    const { rerender } = render(pane(true));
    expect(await screen.findByRole("list", { name: "Server Projects" })).toHaveTextContent(
      "Server 1:/srv/website",
    );
    await user.click(
      screen.getByText("Use a folder on a server as a Project", { selector: ".setfold__title" }),
    );
    const picker = screen.getByRole("combobox", { name: "Server" });
    expect(picker).toHaveTextContent("Server 3");
    await user.click(picker);
    await user.click(await screen.findByRole("option", { name: "Server 1" }));
    expect(picker).toHaveTextContent("Server 1");
    expect(document.body.innerHTML).not.toContain(WEB.serverId);
    rerender(pane(false));
    expect(picker).toHaveTextContent("deploy@web-1");
  });

  describe("its offer of Octant Harness, which a Project's folder threads run on", () => {
    const openForm = async (user: ReturnType<typeof userEvent.setup>) => {
      await user.click(
        await screen.findByText("Use a folder on a server as a Project", {
          selector: ".setfold__title",
        }),
      );
      return within(
        await screen.findByRole("form", { name: "Use a folder on a server as a Project" }),
      );
    };

    it("turns it on beside the folder, and keeps the switch once it is on", async () => {
      const off = harnessControl(false);
      const { user, harness, command } = setup({
        initial: { projects: [] },
        harness: off.control,
      });
      const form = await openForm(user);
      const offer = form.getByRole("switch", { name: "Octant Harness" });
      expect(offer).not.toBeChecked();
      expect(offer).toHaveAccessibleDescription(/^Off\./);
      await user.click(offer);
      expect(off.onChange).toHaveBeenCalledExactlyOnceWith({ ...off.settings, enabled: true });

      harness(harnessControl(true).control);
      expect(offer).toBeChecked();
      expect(offer).toHaveAccessibleDescription(
        "On. You find its endpoints under Models › Octant Harness.",
      );
      expect(offer).toHaveFocus();
      // Nothing is bound by turning it on.
      expect(command).not.toHaveBeenCalled();
    });

    it.each([
      ["already on", harnessControl(true).control],
      ["older than its switch", { settings: undefined, busy: false, onChange: () => undefined }],
    ])("says nothing of it on a computer where it is %s", async (_why, control) => {
      const { user } = setup({ initial: { projects: [] }, harness: control });
      const form = await openForm(user);
      expect(form.queryByRole("switch", { name: "Octant Harness" })).toBeNull();
    });
  });

  it("binds a folder on the chosen server and shows the host's refusal as it arrived", async () => {
    const { command, user } = setup({
      initial: { projects: [] },
      answer: () => ({
        kind: "server-projects-refused",
        reason: "folder-not-found",
        message: "That folder does not exist on the server, or is not a folder.",
      }),
    });
    // Binding a folder is a fold row, closed until the person opens it.
    await user.click(
      await screen.findByText("Use a folder on a server as a Project", {
        selector: ".setfold__title",
      }),
    );
    const form = await screen.findByRole("form", { name: "Use a folder on a server as a Project" });

    await user.type(within(form).getByLabelText("Project name"), "Website");
    await user.type(within(form).getByLabelText("Folder on the server"), "/srv/missing");
    await user.click(within(form).getByRole("button", { name: "Bind folder" }));

    expect(command).toHaveBeenCalledWith({
      kind: "bind-server-project",
      name: "Website",
      serverId: WEB.serverId,
      folder: "/srv/missing",
    });
    expect(
      await screen.findByText("That folder does not exist on the server, or is not a folder."),
    ).toBeVisible();
  });

  it("binds a folder Project on a server when Work is the kind chosen", async () => {
    const { command, user } = setup({ initial: { projects: [] } });
    const form = await screen.findByRole("form", { name: "Use a folder on a server as a Project" });

    await user.click(within(form).getByRole("combobox", { name: "Project kind" }));
    await user.click(await screen.findByRole("option", { name: "Folder threads" }));
    await user.type(within(form).getByLabelText("Project name"), "Notes");
    await user.type(within(form).getByLabelText("Folder on the server"), "/srv/notes");
    await user.click(within(form).getByRole("button", { name: "Bind folder" }));

    expect(command).toHaveBeenCalledWith({
      kind: "bind-server-project",
      name: "Notes",
      serverId: WEB.serverId,
      folder: "/srv/notes",
      mode: "work",
    });
  });

  it("removes a server Project", async () => {
    const { command, user } = setup({
      answer: () => ({ kind: "server-projects-updated", view: { projects: [] } }),
    });

    await user.click(await screen.findByRole("button", { name: "Remove Website" }));

    expect(command).toHaveBeenCalledWith({ kind: "remove-server-project", projectId: SITE.id });
    expect(await screen.findByText("No Project uses a folder on a server yet.")).toBeVisible();
  });

  it("asks for a registered server before a folder can be bound", async () => {
    setup({ initial: { projects: [] }, servers: [] });

    // The closed fold row already says why, and its body says it again.
    expect(await screen.findByText("Add a server first")).toBeVisible();
    expect(screen.getByText("Add a server under Your servers first.")).toBeInTheDocument();
    expect(
      screen.queryByRole("form", { name: "Use a folder on a server as a Project" }),
    ).toBeNull();
  });

  it("offers a server registered above for binding without reopening Settings", async () => {
    let registry: ReadonlyArray<ShieldServer> = [];
    const servers = {
      read: vi.fn(async () => ({ servers: registry, sshAgent: "available" as const })),
      command: vi.fn(async () => {
        registry = [WEB];
        return {
          kind: "shield-servers-updated" as const,
          view: { servers: registry, sshAgent: "available" as const },
        };
      }),
      memberInstall: vi.fn(async () => ({ kind: "member-computers" as const, members: [] })),
    };
    const projects = {
      read: vi.fn(async () => ({ projects: [] })),
      command: vi.fn(),
    };
    const user = userEvent.setup();
    render(
      <ServerAccessPage
        projectNames={new Map()}
        projects={projects as never}
        servers={servers as never}
      />,
    );
    expect(await screen.findByText("Add a server under Your servers first.")).toBeInTheDocument();

    const add = await screen.findByRole("form", { name: "Add a server" });
    await user.type(within(add).getByLabelText("Host alias"), "web-1");
    await user.type(within(add).getByLabelText("Login user"), "deploy");
    await user.click(within(add).getByRole("button", { name: "Add server" }));

    expect(
      await screen.findByRole("form", { name: "Use a folder on a server as a Project" }),
    ).toBeInTheDocument();
  });
});

describe("machines in the person's cloud account", () => {
  const TARGET = { targetId: "example.machines/fake", displayName: "Example Cloud" };
  const MACHINE: CloudMachine = {
    id: "c1000000-0000-4000-8000-000000000001" as CloudMachine["id"],
    targetId: TARGET.targetId,
    name: "Build box",
    recipe: { image: "ubuntu-24.04", size: "small", region: "eu-1" },
    credentialReference: "0b7e5c1a-4c1e-4f3a-9d2b-7a6c5e4d3c2b",
    folder: "/home/octant/work" as CloudMachine["folder"],
    requestedAt: "2026-11-14T12:00:00.000Z" as CloudMachine["requestedAt"],
    lifecycle: "created",
    providerMachineId: "m-1",
    state: "running",
    stateObservedAt: "2026-11-14T12:05:00.000Z" as CloudMachine["requestedAt"],
    endpoint: {
      host: "m-1.machines.test" as NonNullable<CloudMachine["endpoint"]>["host"],
      user: "octant" as NonNullable<CloudMachine["endpoint"]>["user"],
      hostKeys: ["ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIFakeHostKey"],
    },
    costPerHour: {
      amount: "0.0179",
      currency: "USD",
      source: "Example Cloud price list",
      observedAt: "2026-11-14T12:00:00.000Z" as CloudMachine["requestedAt"],
    },
  };

  function cloudSetup(options: {
    readonly cloud: CloudMachinesView | "refused";
    readonly provisioningEnabled?: boolean;
    readonly projects?: ServerProjectsView;
    readonly answer?: (command: CloudMachinesCommand) => CloudMachinesCommandResult;
  }) {
    const cloudMachinesRead = vi.fn(async () => {
      if (options.cloud === "refused")
        throw new Error("Cloud machines are reached only at this computer.");
      return options.cloud;
    });
    const cloudMachinesCommand = vi.fn(
      async (sent: CloudMachinesCommand): Promise<CloudMachinesCommandResult> =>
        options.answer?.(sent) ?? {
          kind: "cloud-machines-updated",
          view: options.cloud === "refused" ? { targets: [], machines: [] } : options.cloud,
        },
    );
    const projects = options.projects ?? { projects: [] };
    const user = userEvent.setup();
    render(
      <ServerProjectsSettings
        cloudMachineProvisioningEnabled={options.provisioningEnabled}
        client={{
          read: async () => projects,
          command: async () => ({ kind: "server-projects-updated", view: projects }),
          cloudMachinesRead,
          cloudMachinesCommand,
        }}
        servers={{ read: async () => ({ servers: [WEB], sshAgent: "available" as const }) }}
      />,
    );
    return { cloudMachinesRead, cloudMachinesCommand, user };
  }

  it("masks the login, folder, machine and hourly rate without changing the refresh target", async () => {
    const cloudMachinesCommand = vi.fn(async (): Promise<CloudMachinesCommandResult> => ({
      kind: "cloud-machines-updated",
      view: { targets: [TARGET], machines: [MACHINE] },
    }));
    const client = {
      read: vi.fn(async () => ({ projects: [{ ...SITE, folder: "/home/private/work" }] })),
      command: vi.fn(),
      cloudMachinesRead: vi.fn(async () => ({ targets: [TARGET], machines: [MACHINE] })),
      cloudMachinesCommand,
    };
    const servers = {
      read: vi.fn(async () => ({ servers: [WEB], sshAgent: "available" as const })),
    };
    const preview = (enabled: boolean) => (
      <SettingsDisplayMaskContext value={{ enabled }}>
        <ServerProjectsSettings client={client} servers={servers} />
      </SettingsDisplayMaskContext>
    );
    const mounted = render(preview(false));
    const row = await screen.findByRole("list", { name: "Cloud machines" });
    expect(row).toHaveTextContent("Build box");
    mounted.rerender(preview(true));
    expect(mounted.container.innerHTML).not.toMatch(
      /Build box|Example Cloud|0\.0179|m-1\.machines|deploy|web-1|private/,
    );
    expect(row).toHaveTextContent("Running");
    expect(row).toHaveTextContent("•••• per hour");
    expect(screen.getByRole("list", { name: "Server Projects" })).toHaveTextContent(
      "Server 1:/home/••••/work",
    );
    expect(client.cloudMachinesRead).toHaveBeenCalledTimes(1);
    await userEvent.setup().click(within(row).getByRole("button", { name: "Refresh Machine 1" }));
    expect(cloudMachinesCommand).toHaveBeenCalledWith({
      kind: "refresh-cloud-machine",
      machineId: MACHINE.id,
    });
    mounted.rerender(preview(false));
    expect(row).toHaveTextContent("0.0179 USD per hour");
  });

  it("keeps machine aliases distinct and bound to the same IDs through refresh and confirmation", async () => {
    const second = {
      ...MACHINE,
      id: "c1000000-0000-4000-8000-000000000002" as CloudMachine["id"],
      name: "Second computer",
    };
    const cloudMachinesCommand = vi.fn(
      async (sent: CloudMachinesCommand): Promise<CloudMachinesCommandResult> =>
        sent.kind === "request-cloud-machine-destroy"
          ? {
              kind: "cloud-machine-destroy-confirmation",
              machineId: second.id,
              name: second.name,
              confirmation: "single-use",
              expiresAt: MACHINE.requestedAt,
            }
          : {
              kind: "cloud-machines-updated",
              view: { targets: [TARGET], machines: [second, MACHINE] },
            },
    );
    const client = {
      read: vi.fn(async () => ({ projects: [] })),
      command: vi.fn(),
      cloudMachinesRead: vi.fn(async () => ({ targets: [TARGET], machines: [MACHINE, second] })),
      cloudMachinesCommand,
    };
    const user = userEvent.setup();
    render(
      <SettingsDisplayMaskContext value={{ enabled: true }}>
        <ServerProjectsSettings client={client} servers={undefined} />
      </SettingsDisplayMaskContext>,
    );
    const list = await screen.findByRole("list", { name: "Cloud machines" });
    await user.click(within(list).getByRole("button", { name: "Refresh Machine 1" }));
    expect(within(list).getAllByRole("listitem")[0]).toHaveTextContent("Machine 2");
    await user.click(within(list).getByRole("button", { name: "Destroy Machine 2" }));
    expect(cloudMachinesCommand).toHaveBeenLastCalledWith({
      kind: "request-cloud-machine-destroy",
      machineId: second.id,
    });
    const dialog = await screen.findByRole("dialog", { name: "Destroy Machine 2?" });
    expect(document.body.innerHTML).not.toMatch(/Second computer|Build box|single-use/);
    await user.click(within(dialog).getByRole("button", { name: "Destroy machine" }));
    expect(cloudMachinesCommand).toHaveBeenLastCalledWith({
      kind: "destroy-cloud-machine",
      machineId: second.id,
      confirmation: "single-use",
    });
  });

  it("hides provisioning by default even when a cloud machine plugin is available", async () => {
    const { cloudMachinesRead } = cloudSetup({ cloud: { targets: [TARGET], machines: [] } });
    await waitFor(() => expect(cloudMachinesRead).toHaveBeenCalled());
    expect(screen.queryByText("Machines in your cloud account")).toBeNull();
  });

  it("is absent when no cloud machine plugin is offered and nothing is on record, and when the host refuses the list", async () => {
    const empty = cloudSetup({ cloud: { targets: [], machines: [] }, provisioningEnabled: true });
    await screen.findByText("Projects on your servers");
    await waitFor(() => expect(empty.cloudMachinesRead).toHaveBeenCalled());
    expect(screen.queryByText("Machines in your cloud account")).toBeNull();
    cleanup();

    const refused = cloudSetup({ cloud: "refused", provisioningEnabled: true });
    await screen.findByText("Projects on your servers");
    await waitFor(() => expect(refused.cloudMachinesRead).toHaveBeenCalled());
    expect(screen.queryByText("Machines in your cloud account")).toBeNull();
    expect(screen.queryByRole("form", { name: "Create a cloud machine" })).toBeNull();
  });

  it.each(["running", "suspended"] as const)(
    "keeps a %s machine visible when its provider is no longer offered",
    async (state) => {
      const { cloudMachinesCommand } = cloudSetup({
        cloud: {
          targets: [TARGET],
          machines: [{ ...MACHINE, targetId: "older.machines/legacy", state }],
        },
        provisioningEnabled: true,
      });
      const list = await screen.findByRole("list", { name: "Cloud machines" });
      expect(list).toHaveTextContent("Build box");
      expect(list).toHaveTextContent("0.0179 USD per hour");
      expect(list).toHaveTextContent(
        "Check the machine directly in your cloud account. Charges may continue.",
      );
      expect(
        within(list).queryByRole("button", { name: /Refresh|Suspend|Resume|Destroy/ }),
      ).toBeNull();
      expect(
        within(list).getByRole("button", { name: "Bind a Project on Build box" }),
      ).toBeEnabled();
      expect(cloudMachinesCommand).not.toHaveBeenCalled();
    },
  );

  it("lists each machine with its reported state, cost and pinned key, and destroys only after the host's one confirmation", async () => {
    const { cloudMachinesCommand, user } = cloudSetup({
      cloud: { targets: [TARGET], machines: [MACHINE] },
      answer: (sent) =>
        sent.kind === "request-cloud-machine-destroy"
          ? {
              kind: "cloud-machine-destroy-confirmation",
              machineId: MACHINE.id,
              name: MACHINE.name,
              confirmation: "once-for-build-box",
              expiresAt: "2026-11-14T12:10:00.000Z" as CloudMachine["requestedAt"],
            }
          : { kind: "cloud-machines-updated", view: { targets: [TARGET], machines: [MACHINE] } },
    });
    const list = await screen.findByRole("list", { name: "Cloud machines" });
    expect(screen.queryByRole("button", { name: "Create a machine…" })).toBeNull();
    expect(within(list).getByRole("button", { name: "Bind a Project on Build box" })).toBeEnabled();
    const row = within(list).getByText("Build box").closest("li");
    if (row === null) throw new Error("Expected the machine's row");
    expect(row.textContent).toContain("Running · Example Cloud · last seen");
    expect(row.textContent).toContain(
      "0.0179 USD per hour, as reported by Example Cloud price list",
    );
    expect(row.textContent).toContain("host key pinned as the provider reported it");

    await user.click(within(row).getByRole("button", { name: "Suspend Build box" }));
    expect(cloudMachinesCommand).toHaveBeenLastCalledWith({
      kind: "suspend-cloud-machine",
      machineId: MACHINE.id,
    });

    await user.click(within(row).getByRole("button", { name: "Destroy Build box" }));
    expect(cloudMachinesCommand).toHaveBeenLastCalledWith({
      kind: "request-cloud-machine-destroy",
      machineId: MACHINE.id,
    });
    const dialog = await screen.findByRole("dialog", { name: "Destroy Build box?" });
    await user.click(within(dialog).getByRole("button", { name: "Destroy machine" }));
    expect(cloudMachinesCommand).toHaveBeenLastCalledWith({
      kind: "destroy-cloud-machine",
      machineId: MACHINE.id,
      confirmation: "once-for-build-box",
    });
  });

  it("creates a machine from an offered target's recipe and shows the host's refusal as it arrived", async () => {
    const { cloudMachinesCommand, user } = cloudSetup({
      provisioningEnabled: true,
      cloud: { targets: [TARGET], machines: [] },
      answer: () => ({
        kind: "cloud-machines-refused",
        reason: "credential-unavailable",
        message: "The cloud account's credential is not available from the credential broker.",
      }),
    });
    await user.click(await screen.findByRole("button", { name: "Create a machine…" }));
    const form = await screen.findByRole("form", { name: "Create a cloud machine" });
    // The example reads as one, not as a name already filled in.
    expect(within(form).getByLabelText("Machine and Project name")).toHaveAttribute(
      "placeholder",
      "For example, Build box",
    );
    await user.type(within(form).getByLabelText("Machine and Project name"), "Build box");
    await user.type(within(form).getByLabelText("Folder on the machine"), "/home/octant/work");
    await user.type(within(form).getByLabelText("Image"), "ubuntu-24.04");
    await user.type(within(form).getByLabelText("Size"), "small");
    await user.type(within(form).getByLabelText("Region"), "eu-1");
    await user.type(
      within(form).getByLabelText("Cloud account credential reference"),
      "0b7e5c1a-4c1e-4f3a-9d2b-7a6c5e4d3c2b",
    );
    await user.click(within(form).getByRole("button", { name: "Create machine" }));

    expect(cloudMachinesCommand).toHaveBeenCalledWith({
      kind: "create-cloud-machine",
      targetId: TARGET.targetId,
      name: "Build box",
      folder: "/home/octant/work",
      credentialReference: "0b7e5c1a-4c1e-4f3a-9d2b-7a6c5e4d3c2b",
      recipe: { image: "ubuntu-24.04", size: "small", region: "eu-1" },
    });
    expect(
      await within(form).findByText(
        "The cloud account's credential is not available from the credential broker.",
      ),
    ).toBeTruthy();
  });

  it("sends the account environment only when the person names one", async () => {
    const { cloudMachinesCommand, user } = cloudSetup({
      provisioningEnabled: true,
      cloud: { targets: [TARGET], machines: [] },
    });
    await user.click(await screen.findByRole("button", { name: "Create a machine…" }));
    const form = await screen.findByRole("form", { name: "Create a cloud machine" });
    const environment = within(form).getByLabelText("Account environment (optional)");
    expect(environment).toHaveAccessibleDescription(/Leave blank to keep your account's secrets/);
    await user.type(environment, "agents");
    await user.type(within(form).getByLabelText("Machine and Project name"), "Build box");
    await user.type(within(form).getByLabelText("Folder on the machine"), "/home/user");
    await user.type(within(form).getByLabelText("Image"), "ubuntu-24.04");
    await user.type(within(form).getByLabelText("Size"), "default");
    await user.type(within(form).getByLabelText("Region"), "auto");
    await user.type(
      within(form).getByLabelText("Cloud account credential reference"),
      "0b7e5c1a-4c1e-4f3a-9d2b-7a6c5e4d3c2b",
    );
    await user.click(within(form).getByRole("button", { name: "Create machine" }));
    expect(cloudMachinesCommand).toHaveBeenCalledWith(
      expect.objectContaining({
        recipe: {
          image: "ubuntu-24.04",
          size: "default",
          region: "auto",
          environment: "agents",
        },
      }),
    );
  });

  it("offers to look again for an uncertain machine, and to destroy one that is not connected", async () => {
    const { endpoint: _endpoint, ...unconnected } = MACHINE;
    const uncertain: CloudMachine = {
      ...MACHINE,
      id: "c1000000-0000-4000-8000-000000000002" as CloudMachine["id"],
      name: "Lost box",
      lifecycle: "creation-uncertain",
      providerMachineId: undefined,
      state: undefined,
      endpoint: undefined,
    };
    const { cloudMachinesCommand, user } = cloudSetup({
      cloud: { targets: [TARGET], machines: [unconnected, uncertain] },
    });
    const list = await screen.findByRole("list", { name: "Cloud machines" });
    const [first, second] = within(list).getAllByRole("listitem");
    expect(first).toHaveTextContent("This machine exists and may cost money");
    expect(within(first!).getByRole("button", { name: "Destroy Build box" })).toBeEnabled();
    expect(within(second!).queryByRole("button", { name: "Destroy Lost box" })).toBeNull();
    await user.click(within(second!).getByRole("button", { name: "Check again for Lost box" }));
    expect(cloudMachinesCommand).toHaveBeenCalledWith({
      kind: "refresh-cloud-machine",
      machineId: uncertain.id,
    });
  });

  it("stores a pasted cloud account API key through the broker before creating the machine", async () => {
    const storedRef = "0b7e5c1a-4c1e-4f3a-9d2b-7a6c5e4d3c2c" as CloudMachine["credentialReference"];
    const { cloudMachinesCommand, user } = cloudSetup({
      provisioningEnabled: true,
      cloud: { targets: [TARGET], machines: [] },
      answer: (sent) =>
        sent.kind === "store-cloud-machine-credential"
          ? { kind: "cloud-machine-credential-stored", credentialReference: storedRef }
          : { kind: "cloud-machines-updated", view: { targets: [TARGET], machines: [MACHINE] } },
    });
    await user.click(await screen.findByRole("button", { name: "Create a machine…" }));
    const form = await screen.findByRole("form", { name: "Create a cloud machine" });
    await user.type(within(form).getByLabelText("Machine and Project name"), "Build box");
    await user.type(within(form).getByLabelText("Folder on the machine"), "/home/user");
    await user.type(within(form).getByLabelText("Image"), "ubuntu-24.04");
    await user.type(within(form).getByLabelText("Size"), "default");
    await user.type(within(form).getByLabelText("Region"), "auto");
    await user.type(within(form).getByLabelText("Cloud account API key"), "cloud_api_key_value");
    await user.click(within(form).getByRole("button", { name: "Create machine" }));

    expect(cloudMachinesCommand).toHaveBeenNthCalledWith(1, {
      kind: "store-cloud-machine-credential",
      credential: "cloud_api_key_value",
    });
    expect(cloudMachinesCommand).toHaveBeenNthCalledWith(2, {
      kind: "create-cloud-machine",
      targetId: TARGET.targetId,
      name: "Build box",
      folder: "/home/user",
      credentialReference: storedRef,
      recipe: { image: "ubuntu-24.04", size: "default", region: "auto" },
    });
    // A machine made closes the dialog; the next one starts from the stored
    // reference, and the pasted key is gone.
    await waitFor(() =>
      expect(screen.queryByRole("form", { name: "Create a cloud machine" })).toBeNull(),
    );
    await user.click(screen.getByRole("button", { name: "Create a machine…" }));
    const again = await screen.findByRole("form", { name: "Create a cloud machine" });
    expect((within(again).getByLabelText("Cloud account API key") as HTMLInputElement).value).toBe(
      "",
    );
    expect(
      (within(again).getByLabelText("Cloud account credential reference") as HTMLInputElement)
        .value,
    ).toBe(storedRef);
  });

  it("names a suspended machine on its Project and resumes it from there", async () => {
    const suspended = { ...MACHINE, state: "suspended" as const, projectId: SITE.id };
    const { cloudMachinesCommand, user } = cloudSetup({
      cloud: { targets: [TARGET], machines: [suspended] },
      projects: {
        projects: [
          {
            ...SITE,
            cloudMachine: {
              machineId: MACHINE.id,
              targetId: TARGET.targetId,
              state: "suspended",
              stateObservedAt: "2026-11-14T12:05:00.000Z" as CloudMachine["requestedAt"],
            },
          },
        ],
      },
    });
    const projectList = await screen.findByRole("list", { name: "Server Projects" });
    expect(
      within(projectList).getByText(/This machine is suspended; resume it first/),
    ).toBeTruthy();
    await user.click(
      within(projectList).getByRole("button", { name: "Resume the machine for Website" }),
    );
    expect(cloudMachinesCommand).toHaveBeenCalledWith({
      kind: "resume-cloud-machine",
      machineId: MACHINE.id,
    });
  });

  it("threads the signed relayed-preview opener through ServerAccess and ServerProjectsSettings to open a listening relayed preview", async () => {
    const { createRemoteServerLiveOpener } = await import("../home/remoteServerLiveOpener");
    const grantId = `rsg_${"d".repeat(64)}`;
    const relayedView = {
      projectId: String(SITE.id),
      localPort: 0,
      remotePort: 5173,
      endpoint: `/api/server-proxy/${grantId}/`,
      grantId: grantId as never,
      status: "listening" as const,
    };
    const openRemoteServerPage = vi.fn(async () => ({ kind: "opened" as const }));
    const opener = createRemoteServerLiveOpener({
      openRemoteServerPage,
      subscribeRemoteServerPageSigning: () => () => undefined,
    });
    const host = {
      hostId: "11111111-1111-4111-8111-111111111111",
      hostName: "Studio Mac",
      origin: "https://studio.local:9443",
      issueSession: vi.fn(async () => ({
        sessionId: "proxy-1",
        csrfToken: "csrf-1",
        deviceId: "22222222-2222-4222-8222-222222222222",
        hostId: "11111111-1111-4111-8111-111111111111",
        origin: "https://studio.local:9443",
        credentialGeneration: 1,
        protocolVersion: 1 as const,
        authenticationVersion: 1 as const,
        capabilityDigest: "a".repeat(64),
        issuedAt: "2026-11-14T12:00:00.000Z",
        expiresAt: "2026-11-14T13:00:00.000Z",
        idleExpiresAt: "2026-11-14T12:30:00.000Z",
        absoluteExpiresAt: "2026-11-15T12:00:00.000Z",
      })),
      sign: vi.fn(async () => "sig-1"),
    };
    const user = userEvent.setup();
    render(
      <ServerAccessPage
        onOpenRelayedPreview={(view) =>
          view.grantId === undefined
            ? Promise.resolve({ kind: "refused", message: "Missing grant" })
            : opener.openServerProjectPreview(
                host,
                {
                  projectId: view.projectId,
                  remotePort: view.remotePort,
                  grantId: String(view.grantId),
                },
                "octant-browser",
              )
        }
        projectNames={new Map()}
        projects={{
          read: async () => ({ projects: [SITE] }),
          command: vi.fn(),
          previewRead: async () => relayedView,
          previewCommand: vi.fn(),
        }}
        servers={{
          read: async () => ({ servers: [WEB], sshAgent: "available" as const }),
          command: vi.fn(),
          memberInstall: vi.fn(async () => ({ kind: "member-computers" as const, members: [] })),
        }}
      />,
    );
    const projectList = await screen.findByRole("list", { name: "Server Projects" });
    await user.click(within(projectList).getByText("Dev server preview"));
    expect(within(projectList).queryByRole("link", { name: "Open preview" })).toBeNull();
    await user.click(await within(projectList).findByRole("button", { name: "Open preview" }));
    expect(openRemoteServerPage).toHaveBeenCalledWith(
      expect.objectContaining({
        hostId: host.hostId,
        listenerOrigin: host.origin,
        grant: expect.objectContaining({ grantId, port: 5173 }),
      }),
    );
    opener.dispose();
  });
});
