import { SettingsDisplayMaskContext } from "../privacy/displayMask";
import type {
  ShieldServer,
  ShieldServersCommand,
  ShieldServersCommandResult,
  ShieldServersView,
} from "@octant/contracts/shield-servers";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { chooseSelectFieldOption } from "../test/chooseSelectFieldOption.test-support";
import {
  SHIELD_PROJECT_SERVERS_NOTE,
  SHIELD_SERVERS_ALWAYS_ASK_NOTE,
  SHIELD_SERVERS_ALWAYS_ASK_STATE,
  SHIELD_SSH_AGENT_MISSING_NOTE,
  ServerPermissionsSettings,
  ShieldServersSettings,
} from "./ShieldServersSettings";

const WEB: ShieldServer = {
  serverId: "5e7e0000-0000-4000-8000-000000000001" as ShieldServer["serverId"],
  alias: "web-1",
  user: "deploy",
  profile: "operate",
  deployCommands: ["./deploy.sh"],
  runbookPath: "/Users/me/notes/web-1.md",
};

function view(overrides: Partial<ShieldServersView> = {}): ShieldServersView {
  return { servers: [WEB], sshAgent: "available", ...overrides } as ShieldServersView;
}

const PROJECT_ID = "7f1c2d3e-0000-4000-8000-000000000001";
const OTHER_PROJECT_ID = "7f1c2d3e-0000-4000-8000-000000000002";
const PROJECTS = new Map([
  [PROJECT_ID, "Atlas"],
  [OTHER_PROJECT_ID, "Beacon"],
]);

const DB: ShieldServer = {
  serverId: "5e7e0000-0000-4000-8000-000000000002" as ShieldServer["serverId"],
  alias: "db-1",
  user: "ops",
  profile: "read-only",
  deployCommands: [],
};

const WEB_FIELDS = {
  alias: "web-1",
  user: "deploy",
  profile: "operate",
  deployCommands: ["./deploy.sh"],
  runbookPath: "/Users/me/notes/web-1.md",
} as const;

function projectView(projectId: string, override: ShieldServersView["servers"] | null) {
  return view({ project: { projectId, override } } as Partial<ShieldServersView>);
}

async function chooseProject(user: ReturnType<typeof userEvent.setup>, name: string) {
  // A Project's list is a fold row, closed until the person opens it.
  const fold = (await screen.findByText("Project", { selector: ".setfold__title" })).closest(
    "details",
  );
  const summary = fold?.querySelector("summary");
  if (fold?.open === false && summary instanceof HTMLElement) await user.click(summary);
  await chooseSelectFieldOption(
    user,
    await screen.findByRole("combobox", { name: "Project" }),
    name,
  );
}

function setup(options: {
  readonly initial?: ShieldServersView;
  readonly projectViews?: Readonly<Record<string, ShieldServersView>>;
  readonly answer?: (command: ShieldServersCommand) => ShieldServersCommandResult;
}) {
  const initial = options.initial ?? view();
  const read = vi.fn(async (projectId?: string) =>
    projectId === undefined ? initial : (options.projectViews?.[projectId] ?? initial),
  );
  const command = vi.fn(
    async (sent: ShieldServersCommand): Promise<ShieldServersCommandResult> =>
      options.answer?.(sent) ?? { kind: "shield-servers-updated", view: initial },
  );
  const user = userEvent.setup();
  render(<ShieldServersSettings client={{ read, command }} projectNames={PROJECTS} />);
  return { read, command, user };
}

describe("ShieldServersSettings", () => {
  it("keeps server numbers across reorder, distinguishes discovered aliases and hides refusals", async () => {
    const user = userEvent.setup();
    const keyed = { ...DB, signIn: "octant-key" } as const;
    const command = vi.fn(
      async (): Promise<ShieldServersCommandResult> => ({
        kind: "shield-servers-refused",
        reason: "unavailable",
        message: "PrivateRelay refused.",
      }),
    );
    const preview = (enabled: boolean, servers: ReadonlyArray<ShieldServer>) => (
      <SettingsDisplayMaskContext value={{ enabled }}>
        <ShieldServersSettings
          client={{
            read: async () => view({ servers, discoveredHosts: [{ alias: WEB.serverId }] }),
            command,
          }}
          projectNames={PROJECTS}
        />
      </SettingsDisplayMaskContext>
    );
    const mounted = render(preview(true, [WEB, keyed]));
    expect(await screen.findByRole("button", { name: "Show the key for Server 2" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Customize Server 3" })).toBeVisible();
    mounted.rerender(preview(true, [keyed, WEB]));
    await waitFor(() =>
      expect(screen.getAllByRole("group")[0]).toHaveAccessibleName("Server 2 setting"),
    );
    await user.click(screen.getByRole("button", { name: "Show the key for Server 2" }));
    expect(await screen.findByText("The key could not be shown.")).toBeVisible();
    expect(command).toHaveBeenCalledWith({ kind: "show-server-key", serverId: DB.serverId });
    await user.click(screen.getByRole("button", { name: "Remove Server 1" }));
    expect(await screen.findByText("The server settings could not be saved.")).toBeVisible();
    expect(command).toHaveBeenCalledWith({ kind: "remove-server", serverId: WEB.serverId });
    expect(document.body.innerHTML).not.toContain("PrivateRelay");
    expect(document.body.innerHTML).not.toContain(WEB.serverId);
    expect(document.body.innerHTML).not.toContain(DB.serverId);
    mounted.rerender(preview(false, [keyed, WEB]));
    expect(screen.getAllByText("PrivateRelay refused.")).toHaveLength(2);
  });

  it("masks registered and discovered SSH names, logins and runbook paths without editing the registry", async () => {
    const privateServer = {
      ...WEB,
      alias: "Lighthouse",
      user: "Sailor",
      runbookPath: "/Users/Sailor/notes/plan.md",
    };
    const snapshot = view({
      servers: [privateServer],
      discoveredHosts: [{ alias: "Cottage", hostName: "internal.test", user: "Guest" }],
    });
    const client = { read: vi.fn(async () => snapshot), command: vi.fn() };
    const preview = (enabled: boolean) => (
      <SettingsDisplayMaskContext value={{ enabled }}>
        <ShieldServersSettings client={client} projectNames={PROJECTS} />
      </SettingsDisplayMaskContext>
    );
    const mounted = render(preview(false));
    const edit = await screen.findByRole("button", { name: "Change Lighthouse" });
    await userEvent.setup().click(edit);
    // The add form stands on the same page, so the field is read in the row's own form.
    const loginUser = () => {
      const form = screen.getByRole("button", { name: "Save changes" }).closest("form");
      if (form === null) throw new Error("The change form is open under its row.");
      return within(form).getByLabelText("Login user");
    };
    expect(loginUser()).toHaveValue("Sailor");
    mounted.rerender(preview(true));
    expect(mounted.container.innerHTML).not.toMatch(
      /Lighthouse|Sailor|Cottage|internal\.test|Guest/,
    );
    expect(loginUser()).toHaveValue("••••");
    mounted.rerender(preview(false));
    expect(loginUser()).toHaveValue("Sailor");
    expect(client.command).not.toHaveBeenCalled();
  });

  it("gives each registered server a row with its login, profile and deploy count, and its runbook behind More", async () => {
    const { user } = setup({});

    const row = await screen.findByRole("group", { name: "web-1 setting" });
    expect(within(row).getByText("deploy@web-1 · Operate · 1 deploy command")).toBeVisible();
    expect(within(row).getByText("/Users/me/notes/web-1.md")).not.toBeVisible();
    await user.click(within(row).getByLabelText("More about web-1"));
    expect(within(row).getByText("/Users/me/notes/web-1.md")).toBeVisible();
    // What every profile shares is the profile fold's closed line, whole inside it.
    const profiles = screen
      .getByText("What each profile allows", { selector: ".setfold__title" })
      .closest("details");
    if (profiles === null) throw new Error("The profile fold is missing.");
    expect(within(profiles).getByText(SHIELD_SERVERS_ALWAYS_ASK_STATE)).toBeVisible();
    expect(within(profiles).getByText(SHIELD_SERVERS_ALWAYS_ASK_NOTE)).toBeInTheDocument();
    expect(screen.queryByText(SHIELD_SSH_AGENT_MISSING_NOTE)).toBeNull();
  });

  it("opens the folded add form for a link followed before the registry had loaded", async () => {
    const initial = view();
    let answer: (loaded: ShieldServersView) => void = () => undefined;
    const read = vi.fn(
      () =>
        new Promise<ShieldServersView>((resolve) => {
          answer = resolve;
        }),
    );
    const command = vi.fn(
      async (): Promise<ShieldServersCommandResult> => ({
        kind: "shield-servers-updated",
        view: initial,
      }),
    );
    const { container } = render(
      <ShieldServersSettings
        client={{ read, command }}
        focusedSetting="shield-servers-add"
        projectNames={PROJECTS}
      />,
    );
    // Nothing is drawn yet: the link arrived first.
    expect(container.querySelector('[data-setting-id="shield-servers-add"]')).toBeNull();
    await act(async () => {
      answer(initial);
    });

    const form = await waitFor(() => {
      const found = container.querySelector<HTMLElement>('[data-setting-id="shield-servers-add"]');
      expect(found).not.toBeNull();
      return found;
    });
    await waitFor(() => expect(form?.closest("details")).toHaveAttribute("open"));
  });

  it("says when no SSH agent is running", async () => {
    setup({ initial: view({ servers: [], sshAgent: "missing" }) });

    expect(await screen.findByText(SHIELD_SSH_AGENT_MISSING_NOTE)).toBeVisible();
    expect(screen.getByText("No servers registered.")).toBeVisible();
  });

  it("registers a server with the typed fields, one deploy command per non-empty line", async () => {
    const { command, user } = setup({ initial: view({ servers: [] }) });
    const form = await screen.findByRole("form", { name: "Add a server" });

    await user.type(within(form).getByLabelText("Host alias"), "db-1");
    await user.type(within(form).getByLabelText("Login user"), "ops");
    await chooseSelectFieldOption(
      user,
      within(form).getByRole("combobox", { name: "Profile" }),
      "Operate",
    );
    await user.type(
      within(form).getByLabelText("Deploy commands (one per line)"),
      "systemctl restart app{Enter}{Enter}  ./deploy.sh  ",
    );
    await user.type(within(form).getByLabelText("Runbook notes file (optional)"), "/notes/db-1.md");
    await user.click(within(form).getByRole("button", { name: "Add server" }));

    await waitFor(() => expect(command).toHaveBeenCalledOnce());
    expect(command).toHaveBeenCalledWith({
      kind: "register-server",
      server: {
        alias: "db-1",
        user: "ops",
        profile: "operate",
        deployCommands: ["systemctl restart app", "./deploy.sh"],
        runbookPath: "/notes/db-1.md",
      },
    });
  });

  it("registers a server that signs in with a key Octant keeps", async () => {
    const { command, user } = setup({ initial: view({ servers: [] }) });
    const form = await screen.findByRole("form", { name: "Add a server" });

    await user.type(within(form).getByLabelText("Host alias"), "db-1");
    await user.type(within(form).getByLabelText("Login user"), "ops");
    await chooseSelectFieldOption(
      user,
      within(form).getByRole("combobox", { name: "Sign in with" }),
      "A key Octant keeps",
    );
    await user.click(within(form).getByRole("button", { name: "Add server" }));

    await waitFor(() => expect(command).toHaveBeenCalledOnce());
    expect(command).toHaveBeenCalledWith({
      kind: "register-server",
      server: {
        alias: "db-1",
        user: "ops",
        profile: "read-only",
        deployCommands: [],
        signIn: "octant-key",
      },
    });
  });

  it("shows the public line of a server's Octant key, to add on the server", async () => {
    const keyed = { ...DB, signIn: "octant-key" } as ShieldServer;
    const publicKey = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIExample";
    const { command, user } = setup({
      initial: view({ servers: [WEB, keyed] }),
      answer: (sent) =>
        sent.kind === "show-server-key"
          ? { kind: "shield-server-key", serverId: keyed.serverId, publicKey }
          : { kind: "shield-servers-updated", view: view() },
    });

    const show = await screen.findByRole("button", { name: "Show the key for db-1" });
    // A server that signs in with the person's agent has no key to show.
    expect(screen.queryByRole("button", { name: "Show the key for web-1" })).toBeNull();
    await user.click(show);

    expect(await screen.findByText(publicKey)).toBeVisible();
    expect(screen.getByText(/for ops on db-1/)).toBeVisible();
    expect(command).toHaveBeenCalledWith({ kind: "show-server-key", serverId: keyed.serverId });
  });

  it("shows the host's refusal when the key cannot be shown", async () => {
    const keyed = { ...DB, signIn: "octant-key" } as ShieldServer;
    const { user } = setup({
      initial: view({ servers: [keyed] }),
      answer: () => ({
        kind: "shield-servers-refused",
        reason: "key-unavailable",
        message: "Octant could not reach its key store, so no key was made.",
      }),
    });

    await user.click(await screen.findByRole("button", { name: "Show the key for db-1" }));

    expect(
      await screen.findByText("Octant could not reach its key store, so no key was made."),
    ).toBeVisible();
  });

  it("hides deploy commands for a read-only server", async () => {
    const { user } = setup({ initial: view({ servers: [] }) });
    await user.click(await screen.findByText("Add a server"));
    const form = await screen.findByRole("form", { name: "Add a server" });

    expect(within(form).queryByLabelText("Deploy commands (one per line)")).toBeNull();
    await chooseSelectFieldOption(
      user,
      within(form).getByRole("combobox", { name: "Profile" }),
      "Admin",
    );
    expect(within(form).getByLabelText("Deploy commands (one per line)")).toBeVisible();
  });

  it("shows the host's refusal beside the form", async () => {
    const { user } = setup({
      initial: view({ servers: [] }),
      answer: () => ({
        kind: "shield-servers-refused",
        reason: "duplicate-alias",
        message: "A server named web-1 is already registered.",
      }),
    });
    const form = await screen.findByRole("form", { name: "Add a server" });

    await user.type(within(form).getByLabelText("Host alias"), "web-1");
    await user.type(within(form).getByLabelText("Login user"), "deploy");
    await user.click(within(form).getByRole("button", { name: "Add server" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "A server named web-1 is already registered.",
    );
  });

  it("changes a server through the same form", async () => {
    const { command, user } = setup({});

    await user.click(await screen.findByRole("button", { name: "Change web-1" }));
    const form = screen.getByRole("form", { name: "Change web-1" });
    const profile = within(form).getByRole("combobox", { name: "Profile" });
    await chooseSelectFieldOption(user, profile, "Admin");
    await user.click(within(form).getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(command).toHaveBeenCalledOnce());
    expect(command).toHaveBeenCalledWith({
      kind: "change-server",
      serverId: WEB.serverId,
      server: {
        alias: "web-1",
        user: "deploy",
        profile: "admin",
        deployCommands: ["./deploy.sh"],
        runbookPath: "/Users/me/notes/web-1.md",
      },
    });
  });

  it("says a refusal at the server it is about, not beside the form that adds one", async () => {
    const { user } = setup({
      answer: () => ({
        kind: "shield-servers-refused",
        reason: "server-has-projects",
        message: "web-1 holds a server Project.",
      }),
    });

    await user.click(await screen.findByRole("button", { name: "Remove web-1" }));

    const refusal = await screen.findByText("web-1 holds a server Project.");
    expect(refusal).toBeVisible();
    expect(
      within(screen.getByRole("form", { name: "Add a server" })).queryByRole("alert"),
    ).toBeNull();
    expect(
      refusal.compareDocumentPosition(screen.getByText("Add a server", { selector: "span" })) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("keeps on Permissions only what agents may do there, with a way to the servers", async () => {
    const onOpenServers = vi.fn();
    render(
      <ServerPermissionsSettings
        client={{ read: async () => view(), command: vi.fn() }}
        onOpenServers={onOpenServers}
      />,
    );
    const user = userEvent.setup();

    expect(
      await screen.findByRole("switch", { name: "Share local SSH config with agents" }),
    ).toBeVisible();
    expect(
      screen.getByText("What each profile allows", { selector: ".setfold__title" }),
    ).toBeVisible();
    expect(screen.queryByRole("form", { name: "Add a server" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Change web-1" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Open Computers & devices" }));
    expect(onOpenServers).toHaveBeenCalledOnce();
  });

  it("says on Permissions why sharing the SSH config was refused", async () => {
    render(
      <ServerPermissionsSettings
        client={{
          read: async () => view(),
          command: async () => ({
            kind: "shield-servers-refused",
            reason: "unavailable",
            message: "The server list could not be saved on this computer.",
          }),
        }}
        onOpenServers={vi.fn()}
      />,
    );
    const share = await screen.findByRole("switch", {
      name: "Share local SSH config with agents",
    });

    await userEvent.setup().click(share);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The server list could not be saved on this computer.",
    );
    expect(share).not.toBeChecked();
  });

  it("removes a server", async () => {
    const { command, user } = setup({
      answer: () => ({ kind: "shield-servers-updated", view: view({ servers: [] }) }),
    });

    await user.click(await screen.findByRole("button", { name: "Remove web-1" }));

    await waitFor(() => expect(command).toHaveBeenCalledOnce());
    expect(command).toHaveBeenCalledWith({ kind: "remove-server", serverId: WEB.serverId });
    expect(await screen.findByText("No servers registered.")).toBeVisible();
  });

  it("keeps private Project names out of server actions and sends the original Project ID", async () => {
    const user = userEvent.setup();
    const names = new Map([
      [PROJECT_ID, "deploy@internal.example"],
      [OTHER_PROJECT_ID, "ops@internal.example"],
    ]);
    const client = {
      read: vi.fn(async (id?: string) => (id === undefined ? view() : projectView(id, [DB]))),
      command: vi.fn(),
    };
    const pane = (enabled: boolean) => (
      <SettingsDisplayMaskContext value={{ enabled }}>
        <ShieldServersSettings client={client} projectNames={names} />
      </SettingsDisplayMaskContext>
    );
    const { rerender } = render(pane(true));
    await chooseProject(user, "Project 2");
    const remove = await screen.findByRole("button", { name: "Remove Server 2 for Project 2" });
    expect(client.read).toHaveBeenLastCalledWith(OTHER_PROJECT_ID);
    expect(document.body.innerHTML).not.toContain("internal.example");
    expect(document.body.innerHTML).not.toContain(OTHER_PROJECT_ID);
    await user.click(remove);
    expect(client.command).toHaveBeenCalledWith({
      kind: "set-project-servers",
      projectId: OTHER_PROJECT_ID,
      servers: [],
    });
    rerender(pane(false));
    expect(screen.getByRole("combobox", { name: "Project" })).toHaveTextContent(
      "ops@internal.example",
    );
  });

  it("shows a Project's own list in place of the account list", async () => {
    setup({
      projectViews: { [PROJECT_ID]: projectView(PROJECT_ID, [DB]) },
    });

    await chooseProject(userEvent.setup(), "Atlas");

    const own = await screen.findByRole("group", { name: "Atlas servers" });
    const row = within(own).getByRole("group", { name: "db-1 setting" });
    expect(within(row).getByText("ops@db-1 · Read-only")).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Use servers for this Project only" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText(SHIELD_PROJECT_SERVERS_NOTE)).toBeVisible();
  });

  it("starts a Project's own list as a copy of the account list", async () => {
    const { command, user } = setup({
      projectViews: { [PROJECT_ID]: projectView(PROJECT_ID, null) },
      answer: () => ({
        kind: "shield-servers-updated",
        view: projectView(PROJECT_ID, [WEB]),
      }),
    });

    await chooseProject(user, "Atlas");
    expect(
      await screen.findByRole("button", { name: "Use the account's servers" }),
    ).toHaveAttribute("aria-pressed", "true");
    await user.click(screen.getByRole("button", { name: "Use servers for this Project only" }));

    await waitFor(() => expect(command).toHaveBeenCalledOnce());
    expect(command).toHaveBeenCalledWith({
      kind: "set-project-servers",
      projectId: PROJECT_ID,
      servers: [WEB_FIELDS],
    });
    expect(await screen.findByRole("group", { name: "Atlas servers" })).toBeVisible();
  });

  it("says why a Project could not be given a list of its own", async () => {
    const { user } = setup({
      projectViews: { [PROJECT_ID]: projectView(PROJECT_ID, null) },
      answer: () => ({
        kind: "shield-servers-refused",
        reason: "unavailable",
        message: "The server list could not be saved on this computer.",
      }),
    });

    await chooseProject(user, "Atlas");
    await user.click(
      await screen.findByRole("button", { name: "Use servers for this Project only" }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The server list could not be saved on this computer.",
    );
  });

  it("sends the Project's whole list when a server is added to it", async () => {
    const { command, user } = setup({
      projectViews: { [PROJECT_ID]: projectView(PROJECT_ID, [DB]) },
    });

    await chooseProject(user, "Atlas");
    const form = await screen.findByRole("form", { name: "Add a server to Atlas" });
    await user.type(within(form).getByLabelText("Host alias"), "cache-1");
    await user.type(within(form).getByLabelText("Login user"), "ops");
    await user.click(within(form).getByRole("button", { name: "Add server" }));

    await waitFor(() => expect(command).toHaveBeenCalledOnce());
    expect(command).toHaveBeenCalledWith({
      kind: "set-project-servers",
      projectId: PROJECT_ID,
      servers: [
        { alias: "db-1", user: "ops", profile: "read-only", deployCommands: [] },
        { alias: "cache-1", user: "ops", profile: "read-only", deployCommands: [] },
      ],
    });
  });

  it("sends the Project's list without a server that is removed from it", async () => {
    const { command, user } = setup({
      projectViews: { [PROJECT_ID]: projectView(PROJECT_ID, [WEB, DB]) },
    });

    await chooseProject(user, "Atlas");
    await user.click(await screen.findByRole("button", { name: "Remove web-1 for Atlas" }));

    await waitFor(() => expect(command).toHaveBeenCalledOnce());
    expect(command).toHaveBeenCalledWith({
      kind: "set-project-servers",
      projectId: PROJECT_ID,
      servers: [{ alias: "db-1", user: "ops", profile: "read-only", deployCommands: [] }],
    });
  });

  it("sends a Project back to the account list by clearing its own", async () => {
    const { command, user } = setup({
      projectViews: { [PROJECT_ID]: projectView(PROJECT_ID, [DB]) },
      answer: () => ({
        kind: "shield-servers-updated",
        view: projectView(PROJECT_ID, null),
      }),
    });

    await chooseProject(user, "Atlas");
    await user.click(await screen.findByRole("button", { name: "Use the account's servers" }));

    await waitFor(() =>
      expect(command).toHaveBeenCalledWith({
        kind: "clear-project-override",
        projectId: PROJECT_ID,
      }),
    );
    await waitFor(() => expect(screen.queryByRole("group", { name: "Atlas servers" })).toBeNull());
    expect(screen.getByRole("button", { name: "Use the account's servers" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("shows nothing it could save for the newly chosen Project until that Project's list is read", async () => {
    let finishBeacon: (value: ShieldServersView) => void = () => undefined;
    const beacon = new Promise<ShieldServersView>((resolve) => {
      finishBeacon = resolve;
    });
    const read = vi.fn(async (projectId?: string) =>
      projectId === PROJECT_ID
        ? projectView(PROJECT_ID, [DB])
        : projectId === OTHER_PROJECT_ID
          ? beacon
          : view(),
    );
    const command = vi.fn(
      async (): Promise<ShieldServersCommandResult> => ({
        kind: "shield-servers-updated",
        view: view(),
      }),
    );
    const user = userEvent.setup();
    render(<ShieldServersSettings client={{ read, command }} projectNames={PROJECTS} />);

    await chooseProject(user, "Atlas");
    expect(await screen.findByRole("group", { name: "Atlas servers" })).toBeVisible();
    await chooseProject(user, "Beacon");

    expect(await screen.findByText("Reading this Project's servers…")).toBeVisible();
    expect(screen.queryByRole("group", { name: "Atlas servers" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Use the account's servers" })).toBeNull();
    expect(command).not.toHaveBeenCalled();

    finishBeacon(projectView(OTHER_PROJECT_ID, null));
    expect(
      await screen.findByRole("button", { name: "Use the account's servers" }),
    ).toHaveAttribute("aria-pressed", "true");
  });

  it("drops a late answer about the Project that was chosen before", async () => {
    let answerAtlas: (value: ShieldServersCommandResult) => void = () => undefined;
    const atlasAnswer = new Promise<ShieldServersCommandResult>((resolve) => {
      answerAtlas = resolve;
    });
    const read = vi.fn(async (projectId?: string) =>
      projectId === PROJECT_ID
        ? projectView(PROJECT_ID, [DB])
        : projectId === OTHER_PROJECT_ID
          ? projectView(OTHER_PROJECT_ID, null)
          : view(),
    );
    const command = vi.fn(async () => atlasAnswer);
    const user = userEvent.setup();
    render(<ShieldServersSettings client={{ read, command }} projectNames={PROJECTS} />);

    await chooseProject(user, "Atlas");
    await user.click(await screen.findByRole("button", { name: "Remove db-1 for Atlas" }));
    await waitFor(() => expect(command).toHaveBeenCalledOnce());
    await chooseProject(user, "Beacon");
    expect(
      await screen.findByRole("button", { name: "Use the account's servers" }),
    ).toHaveAttribute("aria-pressed", "true");

    answerAtlas({ kind: "shield-servers-updated", view: projectView(PROJECT_ID, []) });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Use the account's servers" })).toBeEnabled(),
    );
    expect(screen.getByRole("button", { name: "Use the account's servers" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.queryByRole("group", { name: "Atlas servers" })).toBeNull();
    expect(screen.queryByText("No servers registered.")).toBeNull();
  });

  it("says servers are managed on the host computer when there is no client", () => {
    render(<ShieldServersSettings client={undefined} projectNames={PROJECTS} />);

    expect(screen.getByText(/managed on the computer running Octant/)).toBeVisible();
  });

  it("shows 1Password SSH readiness, lets the person add discovered SSH config servers, and toggles local SSH discovery", async () => {
    const initial = view({
      servers: [WEB],
      localSshDiscovery: false,
      sshAuth: { agent: "onepassword", localKeys: true },
      discoveredHosts: [
        { alias: "staging", user: "ops", hostName: "staging.example.com" },
        { alias: "bastion", hostName: "10.0.0.9" },
      ],
    });
    const { command, user } = setup({
      initial,
      answer: (sent) => {
        if (sent.kind === "set-local-ssh-discovery") {
          return {
            kind: "shield-servers-updated",
            view: { ...initial, localSshDiscovery: sent.enabled },
          };
        }
        return {
          kind: "shield-servers-updated",
          view: {
            ...initial,
            servers: [...initial.servers, DB],
            discoveredHosts: [{ alias: "bastion", hostName: "10.0.0.9" }],
          },
        };
      },
    });

    expect(
      await screen.findByText(/1Password SSH agent and local SSH keys are ready/),
    ).toBeVisible();

    const discovered = screen.getByRole("list", { name: "Servers from your SSH config" });
    await user.click(within(discovered).getByRole("button", { name: "Add staging as Read-only" }));
    await waitFor(() =>
      expect(command).toHaveBeenCalledWith({
        kind: "register-server",
        server: {
          alias: "staging",
          user: "ops",
          profile: "read-only",
          deployCommands: [],
        },
      }),
    );

    // Discovered server without a user pre-fills the Add a server form.
    await user.click(within(discovered).getByRole("button", { name: "Customize bastion" }));
    const form = await screen.findByRole("form", { name: "Add a server" });
    expect(within(form).getByLabelText("Host alias")).toHaveValue("bastion");

    // Local SSH discovery switch sends set-local-ssh-discovery.
    const toggle = screen.getByRole("switch", { name: "Share local SSH config with agents" });
    expect(toggle).toHaveAttribute("aria-checked", "false");
    await user.click(toggle);
    await waitFor(() =>
      expect(command).toHaveBeenCalledWith({
        kind: "set-local-ssh-discovery",
        enabled: true,
      }),
    );
    expect(toggle).toHaveAttribute("aria-checked", "true");
  });
});
