import { AggregateId, UtcTimestamp } from "@octant/contracts/events";
import type {
  SafeNetworkPlace,
  SafeNetworksCommand,
  SafeNetworksCommandResult,
  SafeNetworksView,
} from "@octant/contracts/safe-networks";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { SettingsDisplayMaskContext } from "../privacy/displayMask";
import { chooseSelectFieldOption } from "../test/chooseSelectFieldOption.test-support";
import { SafeNetworksSettings, type SafeNetworksSettingsProps } from "./SafeNetworksSettings";

const PROJECT_ID = "7f1c2d3e-0000-4000-8000-000000000001";
const OTHER_PROJECT_ID = "7f1c2d3e-0000-4000-8000-000000000002";
const PROJECTS = new Map([
  [PROJECT_ID, "Atlas"],
  [OTHER_PROJECT_ID, "Beacon"],
]);

const ACCOUNT: ReadonlyArray<SafeNetworkPlace> = [
  { kind: "host", host: "registry.example.com", port: 443 },
  { kind: "private-network", tag: "this-mac" },
];

function view(overrides: Partial<SafeNetworksView> = {}): SafeNetworksView {
  return {
    account: ACCOUNT,
    refused: [],
    enforced: true,
    limitsOn: true,
    ...overrides,
  } as SafeNetworksView;
}

function setup(options: {
  readonly initial?: SafeNetworksView;
  readonly projectViews?: Readonly<Record<string, SafeNetworksView>>;
  readonly answer?: (command: SafeNetworksCommand) => SafeNetworksCommandResult;
}) {
  const initial = options.initial ?? view();
  const read = vi.fn(async (projectId?: string) =>
    projectId === undefined ? initial : (options.projectViews?.[projectId] ?? initial),
  );
  const command = vi.fn(
    async (sent: SafeNetworksCommand, _projectId?: string): Promise<SafeNetworksCommandResult> =>
      options.answer?.(sent) ?? { kind: "safe-networks-updated", view: initial },
  );
  const user = userEvent.setup();
  render(<SafeNetworksSettings client={{ read, command }} projectNames={PROJECTS} />);
  return { read, command, user };
}

async function chooseProject(user: ReturnType<typeof userEvent.setup>, name: string) {
  await chooseSelectFieldOption(
    user,
    await screen.findByRole("combobox", { name: "Project" }),
    name,
  );
}

function renderWithMasking(client: SafeNetworksSettingsProps["client"], projectNames = PROJECTS) {
  const pane = (enabled: boolean) => (
    <SettingsDisplayMaskContext value={{ enabled }}>
      <SafeNetworksSettings client={client} projectNames={projectNames} />
    </SettingsDisplayMaskContext>
  );
  const { rerender } = render(pane(false));
  return { user: userEvent.setup(), mask: (enabled: boolean) => rerender(pane(enabled)) };
}

function expectHidden(...details: ReadonlyArray<string>) {
  // Include open picker portals, accessible labels and live values of hidden inputs.
  const values = Array.from(document.querySelectorAll("input"), (input) => input.value);
  const dom = [document.body.innerHTML, ...values].join(" ");
  for (const detail of details) expect(dom).not.toContain(detail);
}

describe("SafeNetworksSettings", () => {
  it("hides both lists, open picker, refusals and drafts without acting on hidden places", async () => {
    const projectNames = new Map([
      [PROJECT_ID, "build.private"],
      [OTHER_PROJECT_ID, "staging.private"],
    ]);
    const own = [{ kind: "domain", domain: "tools.internal", port: 53421 }] as const;
    const initial = view({
      account: [
        { kind: "host", host: "printserver" },
        { kind: "range", range: "2001:db8:1::/48" },
        { kind: "range", range: "192.0.2.0/24" },
      ],
      refused: [
        {
          host: "198.51.100.44",
          port: 52427,
          runtime: "codex",
          requests: 3,
          lastRefusedAt: UtcTimestamp.make(new Date().toISOString()),
        },
      ],
    });
    const project = { projectId: AggregateId.make(PROJECT_ID), override: own };
    const client = {
      read: vi.fn(async (id?: string) => (id ? { ...initial, project } : initial)),
      command: vi
        .fn()
        .mockResolvedValue({ kind: "safe-networks-updated", view: { ...initial, project } }),
    };
    const { user, mask } = renderWithMasking(client, projectNames);
    await chooseProject(user, "build.private");
    const list = within(await screen.findByRole("group", { name: "build.private places" }));
    const host = list.getByLabelText("Host");
    const port = list.getByLabelText("Port (optional)");
    await user.type(host, "unsavednode{Enter}");
    await user.type(host, "  unfinishednode ");
    await user.type(port, "52349");
    await user.click(screen.getByRole("combobox", { name: "Project" }));
    expect(await screen.findByRole("option", { name: "staging.private" })).toBeVisible();

    mask(true);
    expectHidden(
      ...projectNames.keys(),
      ...projectNames.values(),
      "printserver",
      "2001:db8:1::",
      "192.0.2.0",
      "tools.internal",
      "53421",
      "198.51.100.44",
      "52427",
      "unsavednode",
      "unfinishednode",
      "52349",
      "api.example.com",
    );
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(screen.getByText("3 places trusted.")).toBeVisible();
    expect(list.getByText("2 places trusted. Not saved yet.")).toBeVisible();
    expect(screen.getByText(/Codex · 3 requests/)).toBeVisible();
    for (const field of [host, port]) {
      expect(field).toHaveAttribute("readonly");
      expect(field).toHaveValue("••••");
      await user.type(field, "extra{Enter}");
    }
    for (const button of screen.getAllByRole("button", {
      name: /^(Trust|Remove|Save|Add place|Follow every-Project list)\b/,
    })) {
      expect(button).toBeDisabled();
    }
    const limit = screen.getByRole("switch", { name: "Limit where agents can connect" });
    expect(limit).toHaveAttribute("aria-disabled", "true");
    await user.click(limit);
    await user.click(screen.getByRole("button", { name: "Trust hidden place" }));
    await user.click(list.getByRole("button", { name: "Save Project list" }));
    expect(client.command).not.toHaveBeenCalled();

    mask(false);
    expect(host).toHaveValue("  unfinishednode ");
    expect(port).toHaveValue("52349");
    expect(screen.getByRole("button", { name: "Trust 198.51.100.44:52427" })).toBeEnabled();
    expect(
      list.getByRole("button", { name: "Remove Host unsavednode from build.private" }),
    ).toBeEnabled();
    await user.click(list.getByRole("button", { name: "Add place" }));
    await user.click(list.getByRole("button", { name: "Save Project list" }));
    expect(client.command).toHaveBeenCalledWith(
      {
        kind: "set-places",
        scope: { kind: "project", projectId: PROJECT_ID },
        places: [
          ...own,
          { kind: "host", host: "unsavednode" },
          { kind: "host", host: "unfinishednode", port: 52349 },
        ],
      },
      PROJECT_ID,
    );
    expect(client.read).toHaveBeenCalledTimes(2);
  });

  it("masks late reads even inside the closed fold, then restores the original places", async () => {
    const read = Promise.withResolvers<SafeNetworksView>();
    const client = { read: vi.fn(() => read.promise), command: vi.fn() };
    const { user, mask } = renderWithMasking(client);
    mask(true);
    await act(async () => read.resolve(view({ limitsOn: false })));
    expect(screen.getByText("2 places saved, not used while limits are off")).toBeVisible();
    expectHidden("registry.example.com", "port 443");
    await user.click(screen.getByText("Safe networks", { selector: ".setfold__title" }));
    expect(screen.getByText("2 places trusted.")).toBeVisible();
    expectHidden("registry.example.com", "port 443");
    mask(false);
    expect(screen.getByText("registry.example.com")).toBeVisible();
    expect(client.read).toHaveBeenCalledOnce();
    expect(client.command).not.toHaveBeenCalled();
  });

  it("closes the private network menu and restores its draft selection", async () => {
    const client = { read: async () => view(), command: vi.fn() };
    const { user, mask } = renderWithMasking(client);
    await chooseSelectFieldOption(
      user,
      await screen.findByRole("combobox", { name: "Kind of place for Every Project" }),
      "Private network",
    );
    const picker = () =>
      screen.getByRole("combobox", { name: "Private network for Every Project" });
    await chooseSelectFieldOption(user, picker(), "Overlay network");
    await user.click(picker());
    expect(await screen.findByRole("option", { name: "Local network" })).toBeVisible();
    mask(true);
    expect(screen.queryByRole("listbox")).toBeNull();
    expectHidden("This Mac", "Overlay network", "overlay-network", "Local network");
    expect(screen.getByRole("button", { name: "Add place" })).toBeDisabled();
    mask(false);
    expect(picker()).toHaveTextContent("Overlay network");
    expect(client.command).not.toHaveBeenCalled();
  });

  it("withholds existing and late host errors while keeping refusal status and original details", async () => {
    const answer = Promise.withResolvers<SafeNetworksCommandResult>();
    const refusal = { kind: "safe-networks-refused", reason: "invalid-place" } as const;
    const client = {
      read: async () => view(),
      command: vi
        .fn()
        .mockResolvedValueOnce({ ...refusal, message: "Cannot apply to localgateway" })
        .mockReturnValueOnce(answer.promise),
    };
    const { user, mask } = renderWithMasking(client);
    await user.click(await screen.findByRole("switch", { name: "Limit where agents can connect" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Cannot apply to localgateway");
    await user.type(screen.getByLabelText("Host"), "workstation{Enter}");
    await user.click(screen.getByRole("button", { name: "Save every-Project list" }));
    mask(true);
    expectHidden("localgateway", "workstation");
    await act(async () =>
      answer.resolve({ ...refusal, message: "Rejected by othergateway", placeIndex: 2 }),
    );
    expect(screen.getByText("Refused")).toBeVisible();
    expect(screen.getAllByRole("alert")).toHaveLength(2);
    expectHidden("localgateway", "workstation", "othergateway");
    mask(false);
    expect(screen.getByText("Cannot apply to localgateway")).toBeVisible();
    expect(screen.getByText("Rejected by othergateway")).toBeVisible();
    expect(screen.getByText("workstation")).toBeVisible();
    expect(client.command).toHaveBeenCalledTimes(2);
  });

  it("lists the every-Project places and says what is refused outside them", async () => {
    setup({});

    const list = await screen.findByRole("group", { name: "Every Project places" });
    // The switch and the places it holds runtimes to are one section.
    expect(screen.getAllByRole("heading").map((heading) => heading.textContent)).toEqual([
      "Network limits",
    ]);
    expect(within(list).getByText("registry.example.com")).toBeVisible();
    expect(within(list).getByText("port 443")).toBeVisible();
    expect(within(list).getByText("This Mac")).toBeVisible();
    // Recently refused is a closed fold row whose line says it is empty.
    expect(screen.getByText("Nothing has been refused lately")).toBeVisible();
  });

  it("adds a domain and saves the whole every-Project list", async () => {
    const { command, user } = setup({});
    const list = await screen.findByRole("group", { name: "Every Project places" });

    await chooseSelectFieldOption(
      user,
      within(list).getByRole("combobox", { name: "Kind of place for Every Project" }),
      "Domain",
    );
    await user.type(within(list).getByLabelText("Domain"), "  packages.example.org ");
    await user.type(within(list).getByLabelText("Port (optional)"), "8443");
    await user.click(within(list).getByRole("button", { name: "Add place" }));
    await user.click(within(list).getByRole("button", { name: "Save every-Project list" }));

    await waitFor(() => expect(command).toHaveBeenCalledOnce());
    expect(command).toHaveBeenCalledWith(
      {
        kind: "set-places",
        scope: { kind: "account" },
        places: [...ACCOUNT, { kind: "domain", domain: "packages.example.org", port: 8443 }],
      },
      undefined,
    );
  });

  it("removes a place from the list that is saved", async () => {
    const { command, user } = setup({});
    await user.click(
      await screen.findByRole("button", {
        name: "Remove Host registry.example.com, port 443 from Every Project",
      }),
    );
    await user.click(screen.getByRole("button", { name: "Save every-Project list" }));

    await waitFor(() => expect(command).toHaveBeenCalledOnce());
    expect(command.mock.calls[0]?.[0]).toEqual({
      kind: "set-places",
      scope: { kind: "account" },
      places: [{ kind: "private-network", tag: "this-mac" }],
    });
  });

  it("shows the host's refusal beside the place it refused and keeps the list as typed", async () => {
    const { user } = setup({
      answer: () => ({
        kind: "safe-networks-refused",
        reason: "covers-link-local",
        message: "That range covers link-local addresses, which no place may trust.",
        placeIndex: 2,
      }),
    });
    const list = await screen.findByRole("group", { name: "Every Project places" });
    await chooseSelectFieldOption(
      user,
      within(list).getByRole("combobox", { name: "Kind of place for Every Project" }),
      "Address range",
    );
    await user.type(within(list).getByLabelText("Address range"), "169.254.0.0/16");
    await user.click(within(list).getByRole("button", { name: "Add place" }));
    await user.click(within(list).getByRole("button", { name: "Save every-Project list" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "That range covers link-local addresses, which no place may trust.",
    );
    const refusedRow = within(list).getByText("169.254.0.0/16").closest("li");
    expect(refusedRow).toHaveAttribute("data-refused", "true");
    expect(within(refusedRow as HTMLElement).getByText("Refused")).toBeVisible();
  });

  it("holds Add place until the place has a name or address", async () => {
    const { user } = setup({});
    const list = await screen.findByRole("group", { name: "Every Project places" });
    const addPlace = within(list).getByRole("button", { name: "Add place" });
    expect(addPlace).toBeDisabled();
    await user.type(within(list).getByLabelText("Host"), "   ");
    expect(addPlace).toBeDisabled();
    await user.type(within(list).getByLabelText("Host"), "example.com");
    expect(addPlace).toBeEnabled();
  });

  it("does not send a port that is not a number from 1 to 65535", async () => {
    const { command, user } = setup({});
    const list = await screen.findByRole("group", { name: "Every Project places" });
    await user.type(within(list).getByLabelText("Host"), "example.com");
    await user.type(within(list).getByLabelText("Port (optional)"), "70000");
    await user.click(within(list).getByRole("button", { name: "Add place" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "A port is a number from 1 to 65535.",
    );
    // The refusal is the port field's own line, gone once the port changes.
    const portField = within(list).getByLabelText("Port (optional)");
    expect(portField).toHaveAttribute("aria-invalid", "true");
    expect(portField).toHaveAccessibleDescription("A port is a number from 1 to 65535.");
    expect(command).not.toHaveBeenCalled();
    await user.type(portField, "{Backspace}");
    expect(screen.queryByText("A port is a number from 1 to 65535.")).toBeNull();
  });

  it("trusts a refused host in the chosen Project's own list", async () => {
    const own: ReadonlyArray<SafeNetworkPlace> = [{ kind: "domain", domain: "internal.example" }];
    const refused = [
      {
        host: "cdn.example.net",
        port: 443,
        runtime: "codex",
        requests: 3,
        lastRefusedAt: new Date().toISOString(),
      },
    ] as unknown as SafeNetworksView["refused"];
    const { command, user } = setup({
      initial: view({ refused }),
      projectViews: {
        [PROJECT_ID]: view({ refused, project: { projectId: PROJECT_ID, override: own } } as never),
      },
    });
    expect(await screen.findByText("cdn.example.net:443")).toBeVisible();
    expect(screen.getByText(/Codex · 3 requests/)).toBeVisible();

    await chooseProject(user, "Atlas");
    expect(await screen.findByText("Atlas has its own list.")).toBeVisible();
    expect(screen.getByText("Trusting a host adds it to Atlas's own list.")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Trust cdn.example.net:443" }));

    await waitFor(() => expect(command).toHaveBeenCalledOnce());
    expect(command).toHaveBeenCalledWith(
      {
        kind: "set-places",
        scope: { kind: "project", projectId: PROJECT_ID },
        places: [...own, { kind: "host", host: "cdn.example.net", port: 443 }],
      },
      PROJECT_ID,
    );
  });

  it("trusts a refused host for every Project when no Project is chosen", async () => {
    const refused = [
      {
        host: "cdn.example.net",
        port: 443,
        runtime: "claude-sandbox",
        requests: 1,
        lastRefusedAt: new Date().toISOString(),
      },
      {
        host: "docs.example.org",
        port: 443,
        runtime: "claude",
        requests: 2,
        lastRefusedAt: new Date().toISOString(),
      },
    ] as unknown as SafeNetworksView["refused"];
    const { command, user } = setup({ initial: view({ refused }) });

    // Claude's own process and its command sandbox are named apart.
    expect(await screen.findByText(/^Claude commands ·/)).toBeVisible();
    expect(screen.getByText(/^Claude · 2 requests/)).toBeVisible();
    await user.click(await screen.findByRole("button", { name: "Trust cdn.example.net:443" }));

    await waitFor(() => expect(command).toHaveBeenCalledOnce());
    expect(command.mock.calls[0]?.[0]).toEqual({
      kind: "set-places",
      scope: { kind: "account" },
      places: [...ACCOUNT, { kind: "host", host: "cdn.example.net", port: 443 }],
    });
  });

  it("sends a Project back to the every-Project list by clearing its own", async () => {
    const own: ReadonlyArray<SafeNetworkPlace> = [{ kind: "domain", domain: "internal.example" }];
    const { command, user } = setup({
      projectViews: {
        [PROJECT_ID]: view({ project: { projectId: PROJECT_ID, override: own } } as never),
      },
      answer: () => ({
        kind: "safe-networks-updated",
        view: view({ project: { projectId: PROJECT_ID, override: null } } as never),
      }),
    });

    await chooseProject(user, "Atlas");
    await user.click(await screen.findByRole("button", { name: "Follow every-Project list" }));

    await waitFor(() =>
      expect(command).toHaveBeenCalledWith(
        { kind: "clear-project-override", projectId: PROJECT_ID },
        PROJECT_ID,
      ),
    );
    expect(await screen.findByText("Atlas follows the every-Project list.")).toBeVisible();
  });

  it("shows nothing it could save for the newly chosen Project until that Project's list is read", async () => {
    const own: ReadonlyArray<SafeNetworkPlace> = [{ kind: "domain", domain: "internal.example" }];
    const refused = [
      {
        host: "cdn.example.net",
        port: 443,
        runtime: "codex",
        requests: 1,
        lastRefusedAt: new Date().toISOString(),
      },
    ] as unknown as SafeNetworksView["refused"];
    let finishBeacon: (value: SafeNetworksView) => void = () => undefined;
    const beacon = new Promise<SafeNetworksView>((resolve) => {
      finishBeacon = resolve;
    });
    const atlas = view({ refused, project: { projectId: PROJECT_ID, override: own } } as never);
    const read = vi.fn(async (projectId?: string) =>
      projectId === PROJECT_ID ? atlas : projectId === OTHER_PROJECT_ID ? beacon : view(),
    );
    const command = vi.fn(async (): Promise<SafeNetworksCommandResult> => ({
      kind: "safe-networks-updated",
      view: atlas,
    }));
    const user = userEvent.setup();
    render(<SafeNetworksSettings client={{ read, command }} projectNames={PROJECTS} />);

    await chooseProject(user, "Atlas");
    expect(await screen.findByText("Atlas has its own list.")).toBeVisible();
    await chooseProject(user, "Beacon");

    expect(await screen.findByText("Reading this Project's list…")).toBeVisible();
    expect(screen.queryByText("Atlas has its own list.")).toBeNull();
    expect(screen.queryByRole("button", { name: "Save Project list" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Trust cdn.example.net:443" })).toBeNull();
    expect(command).not.toHaveBeenCalled();

    finishBeacon(view({ project: { projectId: OTHER_PROJECT_ID, override: null } } as never));
    expect(await screen.findByText("Beacon follows the every-Project list.")).toBeVisible();
  });

  it("drops a late answer about the Project that was chosen before", async () => {
    const own: ReadonlyArray<SafeNetworkPlace> = [{ kind: "domain", domain: "internal.example" }];
    const refused = [
      {
        host: "cdn.example.net",
        port: 443,
        runtime: "codex",
        requests: 1,
        lastRefusedAt: new Date().toISOString(),
      },
    ] as unknown as SafeNetworksView["refused"];
    let answerAtlas: (value: SafeNetworksCommandResult) => void = () => undefined;
    const atlasAnswer = new Promise<SafeNetworksCommandResult>((resolve) => {
      answerAtlas = resolve;
    });
    const read = vi.fn(async (projectId?: string) =>
      projectId === PROJECT_ID
        ? view({ refused, project: { projectId: PROJECT_ID, override: own } } as never)
        : projectId === OTHER_PROJECT_ID
          ? view({ project: { projectId: OTHER_PROJECT_ID, override: null } } as never)
          : view(),
    );
    const command = vi.fn(async () => atlasAnswer);
    const user = userEvent.setup();
    render(<SafeNetworksSettings client={{ read, command }} projectNames={PROJECTS} />);

    await chooseProject(user, "Atlas");
    await user.click(await screen.findByRole("button", { name: "Trust cdn.example.net:443" }));
    await waitFor(() => expect(command).toHaveBeenCalledOnce());
    await chooseProject(user, "Beacon");
    expect(await screen.findByText("Beacon follows the every-Project list.")).toBeVisible();

    answerAtlas({
      kind: "safe-networks-updated",
      view: view({
        project: {
          projectId: PROJECT_ID,
          override: [...own, { kind: "host", host: "cdn.example.net", port: 443 }],
        },
      } as never),
    });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Use its own list" })).toBeEnabled(),
    );
    expect(screen.getByText("Beacon follows the every-Project list.")).toBeVisible();
    expect(screen.queryByText("internal.example")).toBeNull();
  });

  it("starts a Project's own list from the every-Project places", async () => {
    const { command, user } = setup({
      projectViews: {
        [PROJECT_ID]: view({ project: { projectId: PROJECT_ID, override: null } } as never),
      },
    });

    await chooseProject(user, "Atlas");
    expect(await screen.findByText("Atlas follows the every-Project list.")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Use its own list" }));
    await user.click(screen.getByRole("button", { name: "Save Project list" }));

    await waitFor(() => expect(command).toHaveBeenCalledOnce());
    expect(command.mock.calls[0]?.[0]).toEqual({
      kind: "set-places",
      scope: { kind: "project", projectId: PROJECT_ID },
      places: ACCOUNT,
    });
  });

  it("folds the saved places away while limits are off, and says they are not used", async () => {
    const { user } = setup({ initial: view({ limitsOn: false }) });

    const fold = (
      await screen.findByText("Safe networks", { selector: ".setfold__title" })
    ).closest("details");
    expect(fold).not.toHaveAttribute("open");
    expect(fold).toHaveTextContent("2 places saved, not used while limits are off");
    // Nothing is refused while limits are off, so no list of refusals stands empty.
    expect(screen.queryByText("Recently refused")).toBeNull();

    await user.click(screen.getByText("Safe networks", { selector: ".setfold__title" }));
    expect(screen.getByRole("group", { name: "Every Project places" })).toBeVisible();
  });

  it("opens the folded places for a link that names them", async () => {
    render(
      <SafeNetworksSettings
        client={{ read: async () => view({ limitsOn: false }), command: vi.fn() }}
        focusedSetting="safe-networks"
        projectNames={PROJECTS}
      />,
    );
    await waitFor(() =>
      expect(screen.getByRole("group", { name: "Every Project places" })).toBeVisible(),
    );
    expect(document.querySelector('[data-setting-id="safe-networks"]')).toHaveFocus();
  });

  it("says plainly that network limits are off, and turns them on with a note that it applies at the next launch", async () => {
    const { command, user } = setup({
      initial: view({ limitsOn: false }),
      answer: () => ({ kind: "safe-networks-updated", view: view({ limitsOn: true }) }),
    });

    expect(await screen.findByText(/^Agents can reach any place on the network\./)).toBeVisible();
    await user.click(screen.getByLabelText("More about Limit where agents can connect"));
    expect(screen.getByText(/applies to the next agent you start/i)).toBeVisible();
    await user.click(screen.getByRole("switch", { name: "Limit where agents can connect" }));

    await waitFor(() => expect(command).toHaveBeenCalledOnce());
    expect(command.mock.calls[0]?.[0]).toEqual({ kind: "set-limits", enabled: true });
    // The places the switch now holds runtimes to come out with it.
    expect(await screen.findByRole("group", { name: "Every Project places" })).toBeVisible();
    expect(screen.getByRole("switch", { name: "Limit where agents can connect" })).toBeChecked();
  });

  it("says runtimes on this computer do not run through the rules yet when they are not enforced", async () => {
    setup({ initial: view({ enforced: false, limitsOn: true }) });

    expect(await screen.findByText(/These limits do not work on this computer yet/)).toBeVisible();
    // The saved choice is on, but nothing here is limited by it.
    const limit = screen.getByRole("switch", { name: "Limit where agents can connect" });
    expect(limit).not.toBeChecked();
    expect(limit).toHaveAttribute("aria-disabled", "true");
  });

  it("says the lists could not be read when the host does not answer", async () => {
    const read = vi.fn(async () => {
      throw new Error("offline");
    });
    render(
      <SafeNetworksSettings client={{ read, command: vi.fn() as never }} projectNames={PROJECTS} />,
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Safe networks could not be read from this computer.",
    );
  });
});
