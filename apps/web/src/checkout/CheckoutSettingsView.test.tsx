import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { chooseSelectFieldOption } from "../test/chooseSelectFieldOption.test-support";
import { HostPlatformContext } from "../platform";
import { AgentsModelSettingsContext } from "../providers/agentsModelSettings";
import { CheckoutSettingsView, type CheckoutSettingsUpdate } from "./CheckoutSettingsView";

const settings = {
  defaultExecutionPolicy: "approval-gated",
  defaultPermissionPersistence: "current-session",
  // A host that has the cleanup choices always answers with them, empty for the defaults.
  worktrees: { cleanup: {} },
  version: 1,
  updatedAt: "2026-07-21T12:00:00.000Z",
} as const;

describe("CheckoutSettingsView", () => {
  it("saves the Code default model for the app and terminal through the shared settings update", async () => {
    const providerId = "80000000-0000-4000-8000-0000000000a1";
    const snapshot = {
      instances: [
        {
          id: providerId,
          displayName: "Code account",
          driverKind: "codex",
          configuration: { kind: "codex-cli", binaryPath: "codex" },
          enabled: true,
        },
      ],
      observedStates: [
        {
          instanceId: providerId,
          readiness: "ready",
          processState: "running",
          capabilities: { appManagedTools: "supported", modelSwitch: "supported" },
          models: [
            {
              id: "model-a",
              displayName: "Model A",
              source: "discovered",
              verification: "verified",
              reasoning: "unavailable",
              inputModalities: ["text"],
              options: [],
            },
          ],
        },
      ],
    };
    const update = vi.fn(async (_input: CheckoutSettingsUpdate) => true);
    render(
      <CheckoutSettingsView
        part="threads"
        onUpdate={update}
        settings={settings as never}
        providerSnapshot={snapshot as never}
      />,
    );
    const user = userEvent.setup();
    await user.click(
      screen.getByRole("button", { name: "Default provider and model for general threads" }),
    );
    await user.click(await screen.findByRole("option", { name: "Code account" }));
    await user.click(await screen.findByRole("option", { name: "Model A" }));
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        defaultModel: { providerInstanceId: providerId, modelId: "model-a" },
      }),
    );
  });

  it("offers the terminal shell on a Windows host, Windows PowerShell first, and saves the choice", async () => {
    const update = vi.fn(async (_input: CheckoutSettingsUpdate) => true);
    render(
      <HostPlatformContext.Provider value="win32">
        <CheckoutSettingsView part="editor" onUpdate={update} settings={settings as never} />
      </HostPlatformContext.Provider>,
    );
    const shell = screen.getByRole("combobox", { name: "Terminal shell" });
    expect(shell).toHaveTextContent("Windows PowerShell");
    await chooseSelectFieldOption(userEvent.setup(), shell, "PowerShell 7");
    expect(update).toHaveBeenLastCalledWith(
      expect.objectContaining({ windowsTerminalShell: "pwsh" }),
    );
  });

  it("shows no terminal shell choice on a Mac host, which opens the login shell", () => {
    render(
      <HostPlatformContext.Provider value="darwin">
        <CheckoutSettingsView
          part="editor"
          onUpdate={vi.fn(async () => true)}
          settings={settings as never}
        />
      </HostPlatformContext.Provider>,
    );
    expect(screen.queryByRole("combobox", { name: "Terminal shell" })).toBeNull();
  });

  it("refreshes saved defaults without replacing an unfinished editor field", () => {
    const onUpdate = vi.fn(async () => true);
    const { rerender } = render(
      <CheckoutSettingsView part="editor" onUpdate={onUpdate} settings={settings as never} />,
    );
    const field = screen.getByRole("textbox", { name: "External editor executable" });
    field.focus();
    fireEvent.change(field, { target: { value: "/unfinished" } });
    rerender(
      <CheckoutSettingsView
        part="editor"
        onUpdate={onUpdate}
        settings={{ ...settings, version: 2, defaultDiffLayout: "side-by-side" } as never}
      />,
    );
    expect(screen.getByRole("textbox", { name: "External editor executable" })).toBe(field);
    expect(field).toHaveValue("/unfinished");
    expect(field).toHaveFocus();
    expect(screen.getByRole("button", { name: "Side by side" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("saves Starting workers and the open-worker bound from Settings › Orchestration › Coordinators", async () => {
    const update = vi.fn(async (_input: CheckoutSettingsUpdate) => true);
    render(
      <CheckoutSettingsView onUpdate={update} part="coordinators" settings={settings as never} />,
    );
    const user = userEvent.setup();

    const starting = screen.getByRole("combobox", { name: "Starting workers" });
    expect(starting).toHaveTextContent("Start without asking");
    await chooseSelectFieldOption(user, starting, "Propose for approval");
    expect(update).toHaveBeenLastCalledWith(
      expect.objectContaining({ coordinatorStarting: "propose-for-approval" }),
    );

    const limit = screen.getByRole("spinbutton", { name: "Open workers per coordinator" });
    expect(limit).toHaveValue(6);
    await user.clear(limit);
    await user.type(limit, "10");
    await user.tab();
    expect(update).toHaveBeenLastCalledWith(
      expect.objectContaining({ coordinatorOpenWorkerLimit: 10 }),
    );
    // A later change carries only what it changed; the host keeps the rest.
    expect(update.mock.lastCall?.[0]).not.toHaveProperty("coordinatorStarting");
  });

  it("turns Automatic worker review on, and it is off until then", async () => {
    const update = vi.fn(async (_input: CheckoutSettingsUpdate) => true);
    render(
      <CheckoutSettingsView onUpdate={update} part="coordinators" settings={settings as never} />,
    );
    const review = screen.getByRole("switch", { name: "Automatic worker review" });
    expect(review).not.toBeChecked();
    // Off, nothing is checked, so the row says what turning it on does.
    expect(
      screen.getByText("Has a Reviewer on another provider check a finished worker's changes."),
    ).toBeVisible();

    await userEvent.setup().click(review);

    expect(update).toHaveBeenLastCalledWith(
      expect.objectContaining({ coordinatorAutoReview: true }),
    );
    expect(review).toBeChecked();
  });

  it("asks for a Builder beside Automatic worker review, only while none is chosen", async () => {
    const openSettings = vi.fn();
    const coordinators = (builderSetUp: boolean) => (
      <AgentsModelSettingsContext
        value={{ perThread: false, settings: "thread-model", rolesSetUp: true, builderSetUp }}
      >
        <CheckoutSettingsView
          onOpenSettings={openSettings}
          onUpdate={async () => true}
          part="coordinators"
          settings={settings as never}
        />
      </AgentsModelSettingsContext>
    );
    const { rerender } = render(coordinators(false));
    const row = screen.getByRole("group", { name: "Automatic worker review setting" });
    await userEvent
      .setup()
      .click(within(row).getByRole("button", { name: "Choose a Builder first" }));
    expect(openSettings).toHaveBeenCalledExactlyOnceWith({
      section: "orchestration",
      setting: "model-roles",
    });

    rerender(coordinators(true));
    expect(within(row).queryByRole("button", { name: "Choose a Builder first" })).toBeNull();
    // What else it takes stays with the setting's details.
    expect(row).toHaveTextContent(
      "only when Model roles has a Builder and a model on another provider to use.",
    );
  });

  it("saves where workers are listed from one select, nowhere else by default", async () => {
    const update = vi.fn(async (_input: CheckoutSettingsUpdate) => true);
    render(
      <CheckoutSettingsView onUpdate={update} part="coordinators" settings={settings as never} />,
    );
    const user = userEvent.setup();
    const listing = screen.getByRole("combobox", { name: "Show workers" });
    expect(listing).toHaveTextContent("Nowhere else");

    await chooseSelectFieldOption(user, listing, "In the sidebar");
    expect(update).toHaveBeenLastCalledWith(
      expect.objectContaining({ coordinatorWorkerListing: { sidebar: true, board: false } }),
    );
    await chooseSelectFieldOption(user, listing, "Sidebar and board");
    expect(update).toHaveBeenLastCalledWith(
      expect.objectContaining({ coordinatorWorkerListing: { sidebar: true, board: true } }),
    );
  });

  it("returns Starting workers to the stored choice when the host refuses it", async () => {
    const update = vi.fn(async () => false);
    render(
      <CheckoutSettingsView
        onUpdate={update}
        part="coordinators"
        settings={{ ...settings, coordinatorStarting: "propose-for-approval" } as never}
      />,
    );
    const user = userEvent.setup();
    const starting = screen.getByRole("combobox", { name: "Starting workers" });
    await chooseSelectFieldOption(user, starting, "Start without asking");

    expect(starting).toHaveTextContent("Propose for approval");
    expect(
      within(screen.getByRole("region", { name: "Coordinators" })).getByText(
        "Thread settings could not be saved.",
      ),
    ).toBeVisible();
  });

  it("draws only Coordinators for Orchestration and links to the text every coordinator reads", async () => {
    const openSettings = vi.fn();
    render(
      <CheckoutSettingsView
        onOpenSettings={openSettings}
        onUpdate={async () => true}
        part="coordinators"
        settings={settings as never}
      />,
    );
    const user = userEvent.setup();

    expect(screen.getAllByRole("heading").map((heading) => heading.textContent)).toEqual([
      "Coordinators",
    ]);
    const section = screen.getByRole("region", { name: "Coordinators" });
    await user.click(within(section).getByRole("button", { name: "Instructions" }));
    expect(openSettings).toHaveBeenLastCalledWith({
      section: "instructions",
      setting: "orchestration-instructions",
    });
  });

  it("says in the open Default access list what each level does", async () => {
    const user = userEvent.setup();
    render(
      <CheckoutSettingsView
        onUpdate={async () => true}
        part="threads"
        settings={settings as never}
      />,
    );

    await user.click(screen.getByRole("combobox", { name: "Default access" }));

    const option = await screen.findByRole("option", { name: "Plan" });
    expect(option).toHaveAccessibleDescription("Reads only: no commands or edits");
    expect(screen.getByRole("option", { name: "Accept edits" })).toHaveAccessibleDescription(
      "Edits go through, asks before some commands",
    );
  });

  it("keeps a chosen default mode the moment it is chosen, with no Save step", async () => {
    const update = vi.fn(async () => true);
    render(<CheckoutSettingsView part="threads" onUpdate={update} settings={settings as never} />);

    expect(screen.getByRole("combobox", { name: "Default access" })).toHaveTextContent("Ask first");
    expect(screen.queryByRole("button", { name: /Save/i })).toBeNull();

    const user = userEvent.setup();
    await chooseSelectFieldOption(
      user,
      screen.getByRole("combobox", { name: "Default access" }),
      "Auto",
    );

    expect(update).toHaveBeenCalledWith({
      defaultExecutionPolicy: "approval-gated",
      defaultPermissionPersistence: "current-session",
      defaultAutoApprove: true,
    });
  });

  it("says what the chosen default access does, in one sentence, and keeps each risk", () => {
    const access = (stored: Record<string, unknown>) => {
      const { unmount } = render(
        <CheckoutSettingsView
          part="threads"
          onUpdate={vi.fn(async () => true)}
          settings={{ ...settings, defaultAutoApprove: false, ...stored } as never}
        />,
      );
      const row = screen.getByRole("group", { name: "Default access setting" });
      const read = {
        sentence:
          document
            .getElementById("checkout-default-access-description")
            ?.querySelector("span")
            ?.textContent?.trim() ?? "",
        row: row.textContent ?? "",
      };
      unmount();
      return read;
    };
    const auto = access({ defaultExecutionPolicy: "approval-gated", defaultAutoApprove: true });
    const fullAccess = access({ defaultExecutionPolicy: "full-access", defaultStrict: false });
    const strict = access({ defaultExecutionPolicy: "full-access", defaultStrict: true });
    const askFirst = access({ defaultExecutionPolicy: "approval-gated" });
    const acceptEdits = access({ defaultExecutionPolicy: "auto-accept-edits" });
    const sentences = [
      auto,
      askFirst,
      acceptEdits,
      access({ defaultExecutionPolicy: "plan" }),
      fullAccess,
      strict,
    ].map(({ sentence }) => sentence);
    expect(sentences).toEqual([
      "A reviewer approves actions for you, and you decide when it cannot.",
      "You approve commands and file changes.",
      "Agents change files in the thread's folder, and may ask you before a command.",
      "Agents only read and propose a plan, and change nothing until you approve it.",
      "Agents change any file and run any command without asking, with no sandbox.",
      "Agents change files and run commands without asking, inside a sandbox.",
    ]);
    // Held in a record, so the check that reads every row's source cannot see them.
    for (const sentence of sentences) expect(sentence.length).toBeLessThanOrEqual(84);
    expect(auto.row).toContain("Auto is recommended.");
    // A command known only to read, or one the person's own provider settings
    // allow, runs unasked under Strict too, so neither level promises more.
    expect(askFirst.row).toContain(
      "Commands known only to read, and commands and file changes your own provider settings allow, can run without asking.",
    );
    expect(acceptEdits.row).toContain(
      "unless it is known only to read or your own provider settings allow it",
    );
    expect(acceptEdits.row).toContain("Codex runs them in its own sandbox");
    expect(auto.row).not.toContain("Strict");
    expect(fullAccess.row).toContain("read protected files such as SSH and cloud keys");
    expect(strict.row).not.toContain("no sandbox");
  });

  it("warns once before this machine's first Full access default, and has no Off switch", async () => {
    const stored = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => void stored.set(key, value),
    });
    try {
      const update = vi.fn(async () => true);
      const user = userEvent.setup();
      const { unmount } = render(
        <CheckoutSettingsView part="threads" onUpdate={update} settings={settings as never} />,
      );
      // The retired switch turned Full access's sandbox off. The only sandbox
      // switch now is the opt-in that keeps one, and it starts off.
      expect(screen.queryByRole("switch", { name: /sandbox off|no sandbox/i })).toBeNull();
      expect(screen.getByRole("combobox", { name: "Strict" })).toHaveTextContent("Off");

      await chooseSelectFieldOption(
        user,
        screen.getByRole("combobox", { name: "Default access" }),
        "Full access",
      );
      expect(update).not.toHaveBeenCalled();
      const warning = await screen.findByRole("dialog", { name: "Use Full access?" });
      expect(warning).toHaveTextContent(
        "Agents can change any file and run any command without asking, with no sandbox, and can read protected files such as SSH and cloud keys. Secret values are redacted from what Octant records.",
      );
      await user.click(screen.getByRole("button", { name: "Use Full access" }));
      expect(update).toHaveBeenLastCalledWith(
        expect.objectContaining({ defaultExecutionPolicy: "full-access" }),
      );
      unmount();

      // The second pick on this machine goes straight through.
      const again = vi.fn(async () => true);
      render(<CheckoutSettingsView part="threads" onUpdate={again} settings={settings as never} />);
      await chooseSelectFieldOption(
        user,
        screen.getByRole("combobox", { name: "Default access" }),
        "Full access",
      );
      expect(screen.queryByRole("dialog", { name: "Use Full access?" })).toBeNull();
      expect(again).toHaveBeenCalledWith(
        expect.objectContaining({ defaultExecutionPolicy: "full-access" }),
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("lets one Git requirement switch decide plain folders and threads without a Project", async () => {
    const update = vi.fn(async () => true);
    render(
      <CheckoutSettingsView
        part="threads"
        onUpdate={update}
        settings={{ ...settings, requireGitRepository: true } as never}
      />,
    );

    const requirement = screen.getByRole("switch", { name: "Require a Git repository" });
    expect(requirement).toBeChecked();
    // Off to begin with, so its line says what on does and never how threads start now.
    expect(
      screen.getByText("Lets threads start only in a folder that uses Git."),
    ).toBeInTheDocument();
    expect(screen.getByText(/a thread can start without Git/)).toBeInTheDocument();
    expect(screen.queryByRole("switch", { name: "Threads without a Project" })).toBeNull();

    await userEvent.setup().click(requirement);

    expect(update).toHaveBeenCalledWith({
      defaultExecutionPolicy: "approval-gated",
      defaultPermissionPersistence: "current-session",
      requireGitRepository: false,
    });
  });

  it("keeps an external editor path once the field is finished, not mid-keystroke", async () => {
    const update = vi.fn(async () => true);
    render(<CheckoutSettingsView part="editor" onUpdate={update} settings={settings as never} />);

    const user = userEvent.setup();
    await user.type(
      screen.getByRole("textbox", { name: "External editor executable" }),
      "/usr/local/bin/code",
    );
    // A path is not valid halfway through typing it, so nothing is written
    // until the field is left.
    expect(update).not.toHaveBeenCalled();

    await user.click(screen.getByRole("textbox", { name: "External editor arguments" }));
    await user.paste("--goto\n{file}:{line}:{column}");
    await user.tab();

    expect(update).toHaveBeenLastCalledWith({
      defaultExecutionPolicy: "approval-gated",
      defaultPermissionPersistence: "current-session",
      externalEditor: {
        executable: "/usr/local/bin/code",
        arguments: ["--goto", "{file}:{line}:{column}"],
      },
    });
  });

  it("removes a stored external editor when its path is cleared", async () => {
    const update = vi.fn(async () => true);
    render(
      <CheckoutSettingsView
        part="editor"
        onUpdate={update}
        settings={
          {
            ...settings,
            externalEditor: { executable: "/usr/local/bin/code", arguments: [] },
          } as never
        }
      />,
    );

    const user = userEvent.setup();
    await user.clear(screen.getByRole("textbox", { name: "External editor executable" }));
    await user.tab();

    expect(update).toHaveBeenLastCalledWith({
      defaultExecutionPolicy: "approval-gated",
      defaultPermissionPersistence: "current-session",
      externalEditor: null,
    });
  });

  it.each([
    ["threads", ["Access", "New threads"]],
    ["coordinators", ["Coordinators"]],
    ["editor", ["Editor", "Terminal", "External editor"]],
    ["devices", ["Devices"]],
  ] as const)(
    "gives the %s part only its own sections, open rather than raised as cards",
    (part, titles) => {
      const { container } = render(
        <CheckoutSettingsView
          onUpdate={async () => true}
          part={part}
          settings={settings as never}
        />,
      );

      expect(screen.getAllByRole("heading").map((heading) => heading.textContent)).toEqual(titles);
      expect(container.querySelector("[data-slot='card']")).toBeNull();
      expect(container.querySelectorAll(".settings-card-section--open")).toHaveLength(
        titles.length,
      );
    },
  );

  it("offers access as a list and the diff layout as two buttons", () => {
    const { unmount } = render(
      <CheckoutSettingsView
        onUpdate={async () => true}
        part="threads"
        settings={settings as never}
      />,
    );
    // The five-way mode choice is a select like the Agents posture.
    expect(screen.getByRole("combobox", { name: "Default access" })).toBeVisible();
    unmount();

    render(
      <CheckoutSettingsView
        onUpdate={async () => true}
        part="editor"
        settings={settings as never}
      />,
    );
    expect(screen.getByRole("group", { name: "Default diff layout" })).toBeVisible();
    expect(
      screen.getByRole("textbox", { name: "External editor executable" }).closest(".setrow"),
    ).not.toBeNull();
  });

  it("draws the rows a page adds inside the group they belong to", () => {
    render(
      <CheckoutSettingsView
        onUpdate={async () => true}
        part="coordinators"
        settings={settings as never}
      >
        <p>Coordinators per Project</p>
      </CheckoutSettingsView>,
    );
    expect(
      within(screen.getByRole("region", { name: "Coordinators" }))
        .getByText("Coordinators per Project")
        .closest(".setgroup"),
    ).not.toBeNull();
  });

  it("marks the default diff layout row when Settings search lands on it", () => {
    render(
      <CheckoutSettingsView
        part="editor"
        focusedSetting="code-default-diff-layout"
        onUpdate={async () => true}
        settings={settings as never}
      />,
    );

    expect(screen.getByRole("group", { name: "Default diff layout setting" })).toHaveAttribute(
      "data-focused",
      "true",
    );
  });

  it("keeps a default diff layout the moment it is chosen, with no Save step", async () => {
    const update = vi.fn(async () => true);
    const user = userEvent.setup();
    render(<CheckoutSettingsView part="editor" onUpdate={update} settings={settings as never} />);

    expect(screen.getByRole("button", { name: "Unified" })).toHaveAttribute("aria-pressed", "true");
    await user.click(screen.getByRole("button", { name: "Side by side" }));
    expect(update).toHaveBeenCalledWith({
      defaultExecutionPolicy: "approval-gated",
      defaultPermissionPersistence: "current-session",
      defaultDiffLayout: "side-by-side",
    });
  });

  it("shows the bundled language server on until a person turns it off, and keeps that choice", async () => {
    const update = vi.fn(async () => true);
    const { rerender } = render(
      <CheckoutSettingsView part="editor" onUpdate={update} settings={settings as never} />,
    );

    const services = screen.getByRole("switch", { name: "Language services" });
    expect(services).toBeChecked();
    expect(screen.getByText(/lets you jump to definitions in the editor/)).toBeVisible();

    await userEvent.setup().click(services);
    expect(update).toHaveBeenLastCalledWith({
      defaultExecutionPolicy: "approval-gated",
      defaultPermissionPersistence: "current-session",
      bundledLanguageServer: false,
    });

    rerender(
      <CheckoutSettingsView
        part="editor"
        onUpdate={update}
        settings={{ ...settings, version: 2, bundledLanguageServer: false } as never}
      />,
    );
    expect(screen.getByRole("switch", { name: "Language services" })).not.toBeChecked();
  });

  it("shows Android snapshot boot off until a person turns it on, and keeps that choice", async () => {
    const update = vi.fn(async () => true);
    const { rerender } = render(
      <CheckoutSettingsView part="devices" onUpdate={update} settings={settings as never} />,
    );

    const snapshotBoot = screen.getByRole("switch", { name: "Android snapshot boot" });
    expect(snapshotBoot).not.toBeChecked();
    // What each choice costs is on the row.
    expect(
      screen.getByText(
        "Starts an emulator from a saved state instead of a cold boot of about a minute.",
      ),
    ).toBeVisible();

    await userEvent.setup().click(snapshotBoot);
    expect(update).toHaveBeenLastCalledWith({
      defaultExecutionPolicy: "approval-gated",
      defaultPermissionPersistence: "current-session",
      androidEmulatorSnapshotBoot: true,
    });

    rerender(
      <CheckoutSettingsView
        part="devices"
        onUpdate={update}
        settings={{ ...settings, version: 2, androidEmulatorSnapshotBoot: true } as never}
      />,
    );
    expect(screen.getByRole("switch", { name: "Android snapshot boot" })).toBeChecked();
  });

  it("shows Continue after restart on until a person turns it off, and sends only that change", async () => {
    const update = vi.fn(async () => true);
    const { rerender } = render(
      <CheckoutSettingsView part="threads" onUpdate={update} settings={settings as never} />,
    );

    const restart = screen.getByRole("switch", { name: "Continue after restart" });
    expect(restart).toBeChecked();

    await userEvent.setup().click(restart);
    expect(update).toHaveBeenLastCalledWith({
      defaultExecutionPolicy: "approval-gated",
      defaultPermissionPersistence: "current-session",
      restartContinuation: false,
    });

    rerender(
      <CheckoutSettingsView
        part="threads"
        onUpdate={update}
        settings={{ ...settings, version: 2, restartContinuation: false } as never}
      />,
    );
    expect(screen.getByRole("switch", { name: "Continue after restart" })).not.toBeChecked();
  });

  it("shows the host's choice again when it refuses a switch or pick, and keeps typed text", async () => {
    const update = vi.fn(async () => false);
    const user = userEvent.setup();
    render(<CheckoutSettingsView part="editor" onUpdate={update} settings={settings as never} />);

    const editorSection = screen.getByRole("region", { name: "Editor" });
    const externalSection = screen.getByRole("region", { name: "External editor" });
    const services = screen.getByRole("switch", { name: "Language services" });
    await user.click(services);
    // The refusal is said beside the switch that asked, not two sections down.
    expect(
      await within(editorSection).findByText("Thread settings could not be saved."),
    ).toBeVisible();
    expect(within(externalSection).queryByText("Thread settings could not be saved.")).toBeNull();
    expect(services).toBeChecked();

    await user.click(screen.getByRole("button", { name: "Side by side" }));
    expect(screen.getByRole("button", { name: "Unified" })).toHaveAttribute("aria-pressed", "true");
    expect(within(editorSection).getByText("Thread settings could not be saved.")).toBeVisible();
    expect(screen.getAllByText("Thread settings could not be saved.")).toHaveLength(1);

    const field = screen.getByRole("textbox", { name: "External editor executable" });
    await user.type(field, "/opt/editor");
    fireEvent.blur(field);
    expect(
      await within(externalSection).findByText("Thread settings could not be saved."),
    ).toBeVisible();
    expect(screen.getAllByText("Thread settings could not be saved.")).toHaveLength(1);
    expect(field).toHaveValue("/opt/editor");
  });

  it("shows what the host holds when a quick second change is refused after the first was saved", async () => {
    let saveFirst: (saved: boolean) => void = () => undefined;
    let refuseSecond: (saved: boolean) => void = () => undefined;
    const update = vi
      .fn<(input: unknown) => Promise<boolean>>()
      .mockImplementationOnce(() => new Promise((resolve) => (saveFirst = resolve)))
      .mockImplementationOnce(() => new Promise((resolve) => (refuseSecond = resolve)));
    const user = userEvent.setup();
    const { rerender } = render(
      <CheckoutSettingsView part="editor" onUpdate={update} settings={settings as never} />,
    );

    const services = screen.getByRole("switch", { name: "Language services" });
    await user.click(services);
    await user.click(services);
    // The host saved the first change and refused the second as stale; the
    // reloaded settings arrive before the refusal does.
    rerender(
      <CheckoutSettingsView
        part="editor"
        onUpdate={update}
        settings={{ ...settings, version: 2, bundledLanguageServer: false } as never}
      />,
    );
    await act(async () => saveFirst(true));
    await act(async () => refuseSecond(false));

    expect(await screen.findByText("Thread settings could not be saved.")).toBeVisible();
    expect(services).not.toBeChecked();
  });

  it("puts a switch back when an unfinished editor path keeps the change from being sent", async () => {
    const update = vi.fn(async () => true);
    const user = userEvent.setup();
    render(<CheckoutSettingsView part="editor" onUpdate={update} settings={settings as never} />);

    const field = screen.getByRole("textbox", { name: "External editor executable" });
    await user.type(field, "editor");
    fireEvent.blur(field);
    await user.click(screen.getByRole("switch", { name: "Language services" }));

    expect(update).not.toHaveBeenCalled();
    // Said at the field that needs finishing, not beside the switch that
    // happened to send the change.
    expect(
      within(screen.getByRole("region", { name: "External editor" })).getByText(
        "Enter the full path of the external editor, starting with /.",
      ),
    ).toBeVisible();
    expect(
      screen.getAllByText("Enter the full path of the external editor, starting with /."),
    ).toHaveLength(1);
    expect(screen.getByRole("switch", { name: "Language services" })).toBeChecked();
    expect(field).toHaveValue("editor");
  });

  it("renders detected language servers and debug adapters under Editor & terminal and toggles presets", async () => {
    const update = vi.fn(async () => true);
    const readCodeToolchains = vi.fn(async () => ({
      bundledTypeScript: {
        enabled: true,
        available: true,
        languages: ["typescript" as never],
      },
      languageServers: [
        {
          id: "pyright",
          source: "preset" as const,
          displayName: "Pyright (Python)",
          languages: ["python" as never],
          launchClass: "static" as const,
          executablePath: "/usr/local/bin/pyright-langserver",
          args: ["--stdio"],
          available: true,
          enabled: true,
        },
        {
          id: "rust-analyzer",
          source: "preset" as const,
          displayName: "rust-analyzer (Rust)",
          languages: ["rust" as never],
          launchClass: "static" as const,
          args: [],
          available: false,
          enabled: true,
        },
      ],
      debugAdapters: [
        {
          id: "go-delve",
          adapterId: "10000000-0000-4000-8000-00000000d003/go-delve" as never,
          source: "preset" as const,
          displayName: "Go (Delve)",
          runtimes: ["go" as never],
          importTypes: ["go" as never],
          executablePath: "/usr/local/bin/dlv",
          args: ["dap"],
          available: true,
          enabled: true,
          declaration: {
            runtimes: ["go" as never],
            importTypes: ["go" as never],
            debugPorts: 0 as const,
            launchArguments: { type: "go", program: "{{program}}" },
          },
        },
      ],
    }));
    const user = userEvent.setup();
    render(
      <CheckoutSettingsView
        onUpdate={update}
        part="editor"
        readCodeToolchains={readCodeToolchains}
        settings={settings as never}
      />,
    );

    const pyrightSwitch = await screen.findByRole("switch", { name: "Pyright (Python)" });
    expect(pyrightSwitch).toBeChecked();
    expect(screen.getByRole("switch", { name: "Go (Delve)" })).toBeChecked();
    expect(screen.getByText("/usr/local/bin/pyright-langserver")).toBeVisible();
    // A built-in tool this computer does not have offers nothing to turn on.
    expect(screen.getByText("Not found")).toBeVisible();
    expect(screen.queryByRole("switch", { name: "rust-analyzer (Rust)" })).toBeNull();

    await user.click(pyrightSwitch);
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        codeToolchains: expect.objectContaining({
          disabledPresetIds: ["pyright"],
        }),
      }),
    );
  });

  describe("tools for language servers and debug adapters", () => {
    const languageServer = (id: string, displayName: string, installed = false) => ({
      id,
      source: "preset" as const,
      displayName,
      languages: ["python" as never],
      launchClass: "static" as const,
      ...(installed ? { executablePath: `/usr/bin/${id}` } : {}),
      args: [],
      available: installed,
      enabled: true,
    });
    const inventory = (
      languageServers: ReadonlyArray<object>,
      debugAdapters: ReadonlyArray<object> = [],
    ) =>
      ({
        bundledTypeScript: { enabled: true, available: true, languages: [] },
        languageServers,
        debugAdapters,
      }) as never;
    const missingServers = [
      languageServer("pyright", "Pyright (Python)"),
      languageServer("rust-analyzer", "rust-analyzer (Rust)"),
      languageServer("gopls", "gopls (Go)"),
      languageServer("sourcekit-lsp", "sourcekit-lsp (Swift)"),
    ];
    const open = (readCodeToolchains: () => Promise<never>) =>
      render(
        <CheckoutSettingsView
          onUpdate={vi.fn(async () => true)}
          part="editor"
          readCodeToolchains={readCodeToolchains}
          settings={settings as never}
        />,
      );

    it("marks each field that stops a language server from being added, inside its form", async () => {
      const update = vi.fn(async () => true);
      render(
        <CheckoutSettingsView
          onUpdate={update}
          part="editor"
          readCodeToolchains={async () => inventory([])}
          settings={settings as never}
        />,
      );
      const user = userEvent.setup();

      await user.click(await screen.findByRole("button", { name: "Add language server" }));
      const form = screen.getByRole("dialog", { name: "Add language server" });
      await user.click(within(form).getByRole("button", { name: "Add language server" }));

      expect(update).not.toHaveBeenCalled();
      for (const [name, problem] of [
        ["Name", "Enter a name."],
        ["Executable path", /full path/],
        ["Languages", /at least one language/],
      ] as const) {
        const field = within(form).getByRole("textbox", { name });
        expect(field).toHaveAttribute("aria-invalid", "true");
        expect(field).toHaveAccessibleDescription(problem);
      }

      await user.type(within(form).getByRole("textbox", { name: "Name" }), "Lua");
      expect(within(form).getByRole("textbox", { name: "Name" })).not.toHaveAttribute(
        "aria-invalid",
      );
    });

    it("names every missing one in one row and keeps a row for each that is here", async () => {
      open(async () =>
        inventory([...missingServers.slice(0, 3), languageServer("sourcekit", "Swift", true)]),
      );
      const row = await screen.findByRole("group", { name: "Language servers not found setting" });
      expect(row).toHaveAccessibleDescription(
        expect.stringContaining("Pyright (Python), rust-analyzer (Rust), and gopls (Go)."),
      );
      expect(within(row).queryByRole("switch")).toBeNull();
      const installed = screen.getByRole("group", { name: "Swift setting" });
      expect(within(installed).getByRole("switch", { name: "Swift" })).toBeChecked();
      // Each row is described by its own sentence, not by the section's first.
      expect(installed).toHaveAccessibleDescription(expect.stringContaining("/usr/bin/sourcekit"));
      expect(
        screen.getByRole("group", { name: "Custom language server setting" }),
      ).toHaveAccessibleDescription(expect.stringContaining("Adds a language server of your own"));
    });

    it("looks again on request, and a tool that is found gets its row and its switch", async () => {
      const read = vi
        .fn(async (): Promise<never> => inventory(missingServers))
        .mockResolvedValueOnce(inventory(missingServers))
        .mockResolvedValueOnce(
          inventory([languageServer("pyright", "Pyright (Python)", true), missingServers[1] ?? {}]),
        )
        .mockResolvedValueOnce(
          inventory([
            languageServer("pyright", "Pyright (Python)", true),
            languageServer("rust-analyzer", "rust-analyzer (Rust)", true),
          ]),
        );
      const user = userEvent.setup();
      open(read);
      const check = await screen.findByRole("button", {
        name: "Check for language servers again",
      });
      await user.click(check);
      expect(await screen.findByRole("switch", { name: "Pyright (Python)" })).toBeChecked();
      expect(check).toHaveFocus();
      expect(check).toHaveTextContent("Check again");
      await user.click(check);
      expect(await screen.findByRole("switch", { name: "rust-analyzer (Rust)" })).toBeChecked();
      expect(read).toHaveBeenCalledTimes(3);
      // Nothing is missing any more, so the button went and focus moved on.
      expect(screen.queryByText("Not found")).toBeNull();
      expect(screen.getByRole("button", { name: "Add language server" })).toHaveFocus();
    });

    it("says in both sections that it could not look, and offers Retry until a check can", async () => {
      const read = vi
        .fn(async (): Promise<never> => inventory(missingServers))
        .mockRejectedValueOnce(new Error("offline"));
      const user = userEvent.setup();
      open(read);
      expect(
        await screen.findByText("Couldn't look for language servers on this computer."),
      ).toBeVisible();
      expect(screen.getByText("Couldn't look for debug adapters on this computer.")).toBeVisible();
      await user.click(screen.getAllByRole("button", { name: "Retry" })[0] as HTMLElement);
      expect(await screen.findByText("Not found")).toBeVisible();
      expect(screen.queryByText(/Couldn't look for/)).toBeNull();
      // Retry went with the notice, so focus is on the button that looks again.
      expect(
        screen.getByRole("button", { name: "Check for language servers again" }),
      ).toHaveFocus();
      // Beside a Check again button a failure needs no second way to ask.
      read.mockRejectedValueOnce(new Error("offline"));
      await user.click(screen.getByRole("button", { name: "Check for language servers again" }));
      const failed = await screen.findByText(
        "Couldn't look for language servers on this computer.",
      );
      expect(within(failed.closest("section") as HTMLElement).queryByText("Retry")).toBeNull();
      expect(screen.getByText("Not found")).toBeVisible();
    });

    it("keeps focus on Retry while it fails, and moves it on when nothing is missing", async () => {
      const read = vi
        .fn(async (): Promise<never> => inventory([], []))
        .mockRejectedValueOnce(new Error("offline"))
        .mockRejectedValueOnce(new Error("offline"));
      const user = userEvent.setup();
      open(read);
      await screen.findByText("Couldn't look for debug adapters on this computer.");
      const retry = screen.getAllByRole("button", { name: "Retry" })[1] as HTMLElement;
      await user.click(retry);
      await waitFor(() => expect(retry).not.toHaveAttribute("aria-disabled", "true"));
      expect(read).toHaveBeenCalledTimes(2);
      expect(retry).toHaveFocus();
      await user.click(retry);
      await waitFor(() => expect(screen.queryByText(/Couldn't look for/)).toBeNull());
      expect(screen.getByRole("button", { name: "Add debug adapter" })).toHaveFocus();
    });

    it("says where it looked, and names each section's row and details apart", async () => {
      open(async () => inventory(missingServers, [languageServer("go-delve", "Go (Delve)")]));
      expect(
        await screen.findByRole("group", { name: "Language servers not found setting" }),
      ).toBeVisible();
      expect(screen.getByRole("group", { name: "Debug adapters not found setting" })).toBeVisible();
      for (const [name, way] of [
        ["Language servers not found", "Custom language server"],
        ["Debug adapters not found", "Custom debug adapter"],
      ] as const) {
        const row = screen.getByRole("group", { name: `${name} setting` });
        expect(within(row).getByLabelText(`More about ${name}`)).toBeVisible();
        expect(row).toHaveTextContent(/looks in this computer's usual program folders/);
        expect(row).toHaveTextContent(`by its full path under ${way}`);
      }
    });

    it("keeps the row of one the person added when its program is gone", async () => {
      open(async () =>
        inventory([
          {
            ...languageServer("20000000-0000-4000-8000-000000000001", "Lua"),
            source: "custom",
            executablePath: "/opt/lua",
          },
        ]),
      );
      const row = await screen.findByRole("group", { name: "Lua setting" });
      expect(within(row).getByText("Not found")).toBeVisible();
      expect(within(row).getByRole("switch", { name: "Lua" })).toBeChecked();
      expect(within(row).getByRole("button", { name: "Remove" })).toBeEnabled();
      expect(screen.queryByRole("button", { name: /Check for language servers/ })).toBeNull();
    });
  });
});
