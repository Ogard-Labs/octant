import type { DesktopPaneClient } from "@octant/client-runtime/desktop-pane-client";
import {
  decodeDesktopPaneAnswer,
  decodeDesktopRecipe,
  type DesktopRecipe,
} from "@octant/contracts/desktop-lease";
import { decodeProjectSummary, type ProjectSummary } from "@octant/contracts/projects";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { SettingsDisplayMaskContext } from "../privacy/displayMask";
import { ProjectDesktopRecipeSection } from "./ProjectDesktopRecipeSection";

type CheckoutProjectSummary = Extract<ProjectSummary, { readonly type: "code" }>;

function project(desktopRecipe?: DesktopRecipe): CheckoutProjectSummary {
  const summary = decodeProjectSummary({
    id: "80000000-0000-4000-8000-000000000001",
    type: "code",
    name: "Desktop app",
    lifecycle: "active",
    pinned: false,
    rank: "0/1",
    version: 3,
    createdAt: "2026-10-27T10:00:00.000Z",
    updatedAt: "2026-10-27T10:00:00.000Z",
    binding: { canonicalRoot: "/repositories/desktop-app" },
    bindingRevisionId: "80000000-0000-4000-8000-000000000002",
    codeAccessPersistence: "current-session",
    ...(desktopRecipe === undefined ? {} : { desktopRecipe }),
  });
  if (summary.type !== "code") throw new Error("Expected a Code Project.");
  return summary;
}

const hostLocal = {
  providerId: "host-local",
  displayName: "This host",
  locality: "host-local",
  billed: false,
} as const;

/** A provider run by a local daemon that holds the person's sign-in, with its placements. */
const spaces = {
  providerId: "spaces.example",
  displayName: "Spaces",
  locality: "host-local",
  billed: false,
  daemon: true,
  placements: [
    {
      placementId: "this-machine",
      displayName: "This computer",
      locality: "host-local",
      billed: false,
    },
    {
      placementId: "other-machine",
      displayName: "Your other computer",
      locality: "cloud",
      billed: false,
      choosesMachine: true,
    },
  ],
} as const;

/** The person's machines the host lists for a placement that chooses one. */
const MACHINES = [
  { machineId: "m-7f3a", displayName: "spare mini", online: true },
  { machineId: "m-0b1c", displayName: "old laptop", online: false },
] as const;

function client(
  providers: ReadonlyArray<object>,
  machines:
    | { readonly status: "recipe-machines"; readonly machines: ReadonlyArray<object> }
    | {
        readonly status: "refused";
        readonly reason: "provider-unavailable";
      } = { status: "recipe-machines", machines: MACHINES },
) {
  const request = vi.fn<DesktopPaneClient["request"]>(async (asked) =>
    decodeDesktopPaneAnswer(
      asked.kind === "recipe-machines" ? machines : { status: "recipe-providers", providers },
    ),
  );
  return { request };
}

const savedRecipe = decodeDesktopRecipe({
  providerId: "cloud-desktop",
  screen: { width: 1280, height: 800 },
  network: "none",
  leaseMinutes: 30,
  maximumLeaseMinutes: 240,
  idleMinutes: 15,
});

describe("ProjectDesktopRecipeSection", () => {
  it("lists a provider that needs setup with why, and keeps a recipe from moving to it", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn(async () => true);
    const cloud = {
      providerId: "cloud-desktop",
      displayName: "Cloud desktop",
      locality: "cloud",
      billed: true,
      needsSetup: "no-credential-store",
    } as const;
    render(
      <ProjectDesktopRecipeSection
        client={client([hostLocal, cloud])}
        onChange={onChange}
        project={project()}
      />,
    );

    // The recipe starts from the first provider that is ready, not the first listed.
    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: "Desktop provider" })).toHaveTextContent(
        "This host",
      ),
    );
    await user.click(screen.getByRole("combobox", { name: "Desktop provider" }));
    expect(
      await screen.findByRole("option", { name: "Cloud desktop (needs setup)" }),
    ).toHaveAttribute("aria-disabled", "true");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("tells a person what each unselected provider that needs setup lacks, without opening the list", async () => {
    const cloud = {
      providerId: "cloud-desktop",
      displayName: "Cloud desktop",
      locality: "cloud",
      billed: true,
      needsSetup: "no-credential-store",
    } as const;
    const spacesDown = { ...spaces, needsSetup: "daemon-not-connected" } as const;
    render(
      <ProjectDesktopRecipeSection
        client={client([hostLocal, cloud, spacesDown])}
        onChange={vi.fn(async () => true)}
        project={project()}
      />,
    );
    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: "Desktop provider" })).toHaveTextContent(
        "This host",
      ),
    );
    const list = await screen.findByRole("list", { name: "Providers that need setup" });
    expect(list).toHaveTextContent(/Cloud desktop needs this computer to keep your API key/);
    expect(list).toHaveTextContent(/Spaces needs its app running and signed in/);
  });

  it("says what a saved provider that needs setup lacks, and sets nothing", async () => {
    const onChange = vi.fn(async () => true);
    const spacesDown = { ...spaces, needsSetup: "daemon-not-connected" } as const;
    render(
      <ProjectDesktopRecipeSection
        client={client([spacesDown])}
        onChange={onChange}
        project={project()}
      />,
    );
    expect(await screen.findByText(/needs its app running and signed in/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Set recipe" })).toBeDisabled();
  });

  it("shows a plain Get Cua Spaces link when Cua has no daemon running, and omits it once ready", async () => {
    const user = userEvent.setup();
    const openBrowserExternal = vi.fn(async () => undefined);
    const cuaDown = {
      ...spaces,
      providerId: "cua",
      displayName: "Cua Spaces",
      needsSetup: "daemon-not-connected",
    } as const;
    render(
      <ProjectDesktopRecipeSection
        client={client([hostLocal, cuaDown])}
        externalUrlHost={{ openBrowserExternal }}
        onChange={vi.fn(async () => true)}
        project={project()}
      />,
    );

    const unselectedLink = await screen.findByRole("link", { name: "Get Cua Spaces" });
    expect(unselectedLink).toHaveAttribute("href", "https://cua.ai");
    await user.click(unselectedLink);
    expect(openBrowserExternal).toHaveBeenCalledWith("https://cua.ai");
    cleanup();

    render(
      <ProjectDesktopRecipeSection
        client={client([cuaDown])}
        externalUrlHost={{ openBrowserExternal }}
        onChange={vi.fn(async () => true)}
        project={project()}
      />,
    );
    expect(await screen.findByRole("link", { name: "Get Cua Spaces" })).toHaveAttribute(
      "href",
      "https://cua.ai",
    );
    cleanup();

    const cuaReady = { ...spaces, providerId: "cua", displayName: "Cua Spaces" } as const;
    render(
      <ProjectDesktopRecipeSection
        client={client([cuaReady])}
        externalUrlHost={{ openBrowserExternal }}
        onChange={vi.fn(async () => true)}
        project={project()}
      />,
    );
    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: "Desktop provider" })).toHaveTextContent(
        "Cua Spaces",
      ),
    );
    expect(screen.queryByRole("link", { name: "Get Cua Spaces" })).toBeNull();
  });

  it("sets a recipe on a provider the host offers, with the screen chosen and no network", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn(async () => true);
    const offered = client([hostLocal]);
    render(
      <ProjectDesktopRecipeSection client={offered} onChange={onChange} project={project()} />,
    );

    expect(offered.request).toHaveBeenCalledWith({ kind: "recipe-providers" }, expect.anything());
    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: "Desktop provider" })).toHaveTextContent(
        "This host",
      ),
    );
    await user.click(screen.getByRole("combobox", { name: "Desktop screen size" }));
    await user.click(await screen.findByRole("option", { name: "1920 × 1080" }));
    await user.click(screen.getByRole("button", { name: "Set recipe" }));

    expect(onChange).toHaveBeenCalledWith({
      providerId: "host-local",
      screen: { width: 1920, height: 1080 },
      network: "none",
      leaseMinutes: 30,
      maximumLeaseMinutes: 240,
      idleMinutes: 15,
    });
  });

  it("shows a saved provider the host no longer offers without letting it be saved, and removes the recipe after asking", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn(async () => true);
    render(
      <ProjectDesktopRecipeSection
        client={client([hostLocal])}
        onChange={onChange}
        project={project(savedRecipe)}
      />,
    );

    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: "Desktop provider" })).toHaveTextContent(
        "cloud-desktop (not available on this computer)",
      ),
    );
    expect(screen.getByRole("button", { name: "Save recipe" })).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Remove recipe" }));
    expect(onChange).not.toHaveBeenCalled();
    // The confirmation's own button; the dialog hides the section behind it.
    await user.click(await screen.findByRole("button", { name: "Remove recipe" }));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith(null));
  });

  it("offers a provider's placements and saves the one chosen, with no key and the computer it runs on, starting from its first", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn(async () => true);
    render(
      <ProjectDesktopRecipeSection
        client={client([hostLocal, spaces])}
        onChange={onChange}
        project={project()}
      />,
    );
    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: "Desktop provider" })).toHaveTextContent(
        "This host",
      ),
    );
    // A provider that offers no placements asks for none.
    expect(screen.queryByRole("combobox", { name: "Where the desktop runs" })).toBeNull();
    await user.click(screen.getByRole("combobox", { name: "Desktop provider" }));
    await user.click(await screen.findByRole("option", { name: "Spaces" }));
    expect(screen.getByRole("combobox", { name: "Where the desktop runs" })).toHaveTextContent(
      "This computer",
    );
    // This computer's placement chooses no machine.
    expect(screen.queryByRole("combobox", { name: "Which computer" })).toBeNull();
    await user.click(screen.getByRole("combobox", { name: "Where the desktop runs" }));
    await user.click(await screen.findByRole("option", { name: "Your other computer" }));
    // The person names the computer before the recipe can be set.
    const computer = await screen.findByRole("combobox", { name: "Which computer" });
    expect(screen.getByRole("button", { name: "Set recipe" })).toBeDisabled();
    await user.click(computer);
    expect(
      await screen.findByRole("option", { name: "old laptop (not answering now)" }),
    ).toBeTruthy();
    await user.click(screen.getByRole("option", { name: "spare mini" }));
    await user.click(screen.getByRole("button", { name: "Set recipe" }));

    expect(onChange).toHaveBeenCalledWith({
      providerId: "spaces.example",
      placementId: "other-machine",
      machine: { machineId: "m-7f3a", displayName: "spare mini" },
      screen: { width: 1280, height: 800 },
      network: "none",
      leaseMinutes: 30,
      maximumLeaseMinutes: 240,
      idleMinutes: 15,
    });
  });

  it("keeps a saved placement the host no longer offers from being saved again", async () => {
    const user = userEvent.setup();
    render(
      <ProjectDesktopRecipeSection
        client={client([spaces])}
        onChange={vi.fn(async () => true)}
        project={project(
          decodeDesktopRecipe({
            ...savedRecipe,
            providerId: "spaces.example",
            placementId: "own-cloud",
            screen: { width: 1024, height: 768 },
          }),
        )}
      />,
    );
    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: "Where the desktop runs" })).toHaveTextContent(
        "own-cloud (not available on this computer)",
      ),
    );
    await user.click(screen.getByRole("combobox", { name: "Desktop screen size" }));
    await user.click(await screen.findByRole("option", { name: "1920 × 1080" }));
    expect(screen.getByRole("button", { name: "Save recipe" })).toBeDisabled();
  });

  it("shows the computer a saved recipe names, and says so when the host cannot list them", async () => {
    const saved = project(
      decodeDesktopRecipe({
        ...savedRecipe,
        providerId: "spaces.example",
        placementId: "other-machine",
        machine: { machineId: "m-7f3a", displayName: "spare mini" },
      }),
    );
    const listed = client([spaces]);
    render(
      <ProjectDesktopRecipeSection
        client={listed}
        onChange={vi.fn(async () => true)}
        project={saved}
      />,
    );
    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: "Which computer" })).toHaveTextContent(
        "spare mini",
      ),
    );
    // The saved computer's name shows from the recipe itself, so the listing
    // may still be on its way when it does.
    await waitFor(() =>
      expect(listed.request).toHaveBeenCalledWith(
        { kind: "recipe-machines", providerId: "spaces.example", placementId: "other-machine" },
        expect.anything(),
      ),
    );
    cleanup();

    render(
      <ProjectDesktopRecipeSection
        client={client([spaces], { status: "refused", reason: "provider-unavailable" })}
        onChange={vi.fn(async () => true)}
        project={saved}
      />,
    );
    expect(await screen.findByText(/couldn't list your computers/)).toBeTruthy();
    // The saved computer still shows, so the person sees where the desktop runs.
    expect(screen.getByRole("combobox", { name: "Which computer" })).toHaveTextContent(
      "spare mini",
    );
  });

  it("does not say threads start a desktop before a recipe is set", async () => {
    render(
      <ProjectDesktopRecipeSection
        client={client([hostLocal])}
        onChange={vi.fn(async () => true)}
        project={project()}
      />,
    );
    expect(await screen.findByRole("button", { name: "Set recipe" })).toBeVisible();
    expect(
      screen.getByText(
        /^Set a recipe, and agents in this Project can use the Desktop tool to start a/,
      ),
    ).toBeVisible();
  });

  it("offers nothing to set when the host offers no provider", async () => {
    render(
      <ProjectDesktopRecipeSection
        client={client([])}
        onChange={vi.fn(async () => true)}
        project={project()}
      />,
    );
    expect(await screen.findByText(/No desktop provider is ready on this computer/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Set recipe" })).toBeNull();
    expect(screen.queryByRole("combobox", { name: "Desktop provider" })).toBeNull();
  });

  describe("on a cloud provider that reads the person's key", () => {
    /** A billed cloud provider, offered here as a host offers one only after the person opts in. */
    const cloud = {
      providerId: "cloud-desktop",
      displayName: "Cloud desktops",
      locality: "cloud",
      billed: true,
    } as const;

    function keyClient(key: {
      readonly key: "none" | "saved" | "missing" | "rejected";
      readonly store: "available" | "unavailable";
      readonly releasing?: true;
    }) {
      const request = vi.fn<DesktopPaneClient["request"]>(async (asked) =>
        decodeDesktopPaneAnswer(
          asked.kind === "recipe-key"
            ? { status: "recipe-key", ...key }
            : { status: "recipe-providers", providers: [cloud] },
        ),
      );
      return { request };
    }

    it("keeps the hourly rate draft read-only and never saves a hidden rate", async () => {
      const user = userEvent.setup();
      const onChange = vi.fn(async () => true);
      const asked = keyClient({ key: "saved", store: "available" });
      const recipe = { ...savedRecipe, hourlyCostUsdCents: 6_731 };
      const current = project(recipe);
      const pane = (enabled: boolean) => (
        <SettingsDisplayMaskContext value={{ enabled }}>
          <ProjectDesktopRecipeSection client={asked} onChange={onChange} project={current} />
        </SettingsDisplayMaskContext>
      );
      const { rerender } = render(pane(false));
      // The provider list that makes the saved rate visible is still pending.
      rerender(pane(true));
      const rate = await screen.findByLabelText(/What an hour of this desktop costs/);
      expect(rate).toHaveValue("••••");
      expect(document.body.innerHTML).not.toContain("67.31");
      rerender(pane(false));
      expect(rate).toHaveValue("67.31");
      fireEvent.change(rate, { target: { value: "$82.94" } });
      const save = screen.getByRole("button", { name: "Save recipe" });
      expect(save).toBeEnabled();
      rerender(pane(true));
      expect(rate).toHaveAttribute("readonly");
      expect(rate).toHaveValue("••••");
      expect(document.body.innerHTML).not.toMatch(/67\.31|82\.94|0\.40/);
      expect(save).toBeDisabled();
      fireEvent.click(save);
      expect(onChange).not.toHaveBeenCalled();
      rerender(pane(false));
      expect(rate).toHaveValue("$82.94");
      expect(rate).not.toHaveAttribute("readonly");
      await user.click(save);
      expect(onChange).toHaveBeenCalledExactlyOnceWith({ ...recipe, hourlyCostUsdCents: 8_294 });
      fireEvent.change(rate, { target: { value: "91.765" } });
      expect(screen.getByText(/Enter a cost per hour/)).toBeVisible();
      rerender(pane(true));
      expect(document.body.innerHTML).not.toMatch(/91\.765|0\.40/);
      rerender(pane(false));
      expect(rate).toHaveValue("91.765");
      expect(screen.getByText(/Enter a cost per hour/)).toBeVisible();
    });

    it("blocks an open key removal that would resubmit a hidden saved rate", async () => {
      const onChange = vi.fn(async () => true);
      const asked = keyClient({ key: "saved", store: "available" });
      const recipe = decodeDesktopRecipe({
        ...savedRecipe,
        credentialRef: "80000000-0000-4000-8000-0000000000c1",
        hourlyCostUsdCents: 7_391,
      });
      const current = project(recipe);
      const pane = (enabled: boolean) => (
        <SettingsDisplayMaskContext value={{ enabled }}>
          <ProjectDesktopRecipeSection client={asked} onChange={onChange} project={current} />
        </SettingsDisplayMaskContext>
      );
      const { rerender } = render(pane(false));
      fireEvent.click(await screen.findByRole("button", { name: "Remove key" }));
      const dialog = await screen.findByRole("dialog");
      const confirm = within(dialog).getByRole("button", { name: "Remove key" });
      rerender(pane(true));
      expect(document.body.innerHTML).not.toContain("73.91");
      expect(confirm).toBeDisabled();
      fireEvent.click(confirm);
      expect(onChange).not.toHaveBeenCalled();
      rerender(pane(false));
      expect(confirm).toBeEnabled();
      fireEvent.click(confirm);
      expect(onChange).toHaveBeenCalledExactlyOnceWith(recipe, { action: "remove" });
    });

    it("sets a recipe that bills only with a key and the person's cost per hour, sends the key once, and clears the field", async () => {
      const user = userEvent.setup();
      const onChange = vi.fn(async () => true);
      const asked = keyClient({ key: "none", store: "available" });
      render(
        <ProjectDesktopRecipeSection client={asked} onChange={onChange} project={project()} />,
      );

      expect(await screen.findByText(/No key saved/)).toBeTruthy();
      expect(asked.request).toHaveBeenCalledWith(
        { kind: "recipe-key", projectId: "80000000-0000-4000-8000-000000000001" },
        expect.anything(),
      );
      expect(screen.getByRole("button", { name: "Set recipe" })).toBeDisabled();
      const field = screen.getByLabelText("Cloud desktops API key");
      expect(field).toHaveAttribute("type", "password");
      await user.type(field, "  cloud-key-123  ");
      // A desktop that bills starts from the person's own figure, never a guess.
      expect(screen.getByRole("button", { name: "Set recipe" })).toBeDisabled();
      const cost = screen.getByLabelText("What an hour of this desktop costs you, in US dollars");
      await user.type(cost, "four");
      expect(screen.getByText("Enter a cost per hour in dollars, such as 0.40.")).toBeTruthy();
      expect(screen.getByRole("button", { name: "Set recipe" })).toBeDisabled();
      await user.clear(cost);
      await user.type(cost, "0.4");
      await user.click(screen.getByRole("button", { name: "Set recipe" }));

      expect(onChange).toHaveBeenCalledWith(
        {
          providerId: "cloud-desktop",
          screen: { width: 1280, height: 800 },
          network: "none",
          leaseMinutes: 30,
          maximumLeaseMinutes: 240,
          idleMinutes: 15,
          hourlyCostUsdCents: 40,
        },
        { action: "enter", key: "cloud-key-123" },
      );
      expect(field).toHaveValue("");
      expect(document.body.innerHTML).not.toContain("cloud-key-123");
    });

    it("says the provider refused the saved key, replaces it, and removes it after asking", async () => {
      const user = userEvent.setup();
      const onChange = vi.fn(async () => true);
      const keyed = decodeDesktopRecipe({
        ...savedRecipe,
        credentialRef: "80000000-0000-4000-8000-0000000000c1",
        hourlyCostUsdCents: 125,
      });
      render(
        <ProjectDesktopRecipeSection
          client={keyClient({ key: "rejected", store: "available" })}
          onChange={onChange}
          project={project(keyed)}
        />,
      );

      expect(
        await screen.findByText(/Cloud desktops refused this key when a desktop last started/),
      ).toBeTruthy();
      // Nothing else changed, so only a new key makes the recipe worth saving.
      expect(screen.getByRole("button", { name: "Save recipe" })).toBeDisabled();
      await user.type(screen.getByLabelText("Cloud desktops API key"), "cloud-key-456");
      await user.click(screen.getByRole("button", { name: "Save recipe" }));
      expect(onChange).toHaveBeenLastCalledWith(keyed, { action: "enter", key: "cloud-key-456" });

      await user.click(screen.getByRole("button", { name: "Remove key" }));
      expect(onChange).toHaveBeenCalledTimes(1);
      await user.click(await screen.findByRole("button", { name: "Remove key" }));
      await waitFor(() => expect(onChange).toHaveBeenLastCalledWith(keyed, { action: "remove" }));
    });

    it("says a replaced key stays in the store until its desktops are gone", async () => {
      render(
        <ProjectDesktopRecipeSection
          client={keyClient({ key: "none", store: "available", releasing: true })}
          onChange={vi.fn(async () => true)}
          project={project(decodeDesktopRecipe(savedRecipe))}
        />,
      );
      expect(
        await screen.findByText(/A previous key stays in .* until the desktops made/),
      ).toBeTruthy();
    });

    it("stops saying a previous key is waiting once its desktops are gone", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        const answers: Array<{ releasing?: true }> = [{ releasing: true }, {}];
        const request = vi.fn<DesktopPaneClient["request"]>(async (asked) =>
          decodeDesktopPaneAnswer(
            asked.kind === "recipe-key"
              ? {
                  status: "recipe-key",
                  key: "none",
                  store: "available",
                  ...(answers.length > 1 ? answers.shift() : answers[0]),
                }
              : { status: "recipe-providers", providers: [cloud] },
          ),
        );
        render(
          <ProjectDesktopRecipeSection
            client={{ request }}
            onChange={vi.fn(async () => true)}
            project={project(decodeDesktopRecipe(savedRecipe))}
          />,
        );
        expect(await screen.findByText(/A previous key stays in/)).toBeTruthy();
        await vi.advanceTimersByTimeAsync(5_100);
        await waitFor(() => expect(screen.queryByText(/A previous key stays in/)).toBeNull());
      } finally {
        vi.useRealTimers();
      }
    });

    it("keeps the key field closed on a host with no credential store", async () => {
      render(
        <ProjectDesktopRecipeSection
          client={keyClient({ key: "none", store: "unavailable" })}
          onChange={vi.fn(async () => true)}
          project={project()}
        />,
      );
      expect(await screen.findByText(/cannot reach a credential store here/)).toBeTruthy();
      expect(screen.getByLabelText("Cloud desktops API key")).toBeDisabled();
      expect(screen.getByRole("button", { name: "Set recipe" })).toBeDisabled();
    });

    it("preserves an existing cloud recipe's network setting when editing unrelated fields and lets a person toggle network", async () => {
      const user = userEvent.setup();
      const onChange = vi.fn(async () => true);
      const networkAllowed = decodeDesktopRecipe({
        ...savedRecipe,
        credentialRef: "80000000-0000-4000-8000-0000000000c1",
        hourlyCostUsdCents: 125,
        network: "allow",
      });
      render(
        <ProjectDesktopRecipeSection
          client={keyClient({ key: "saved", store: "available" })}
          onChange={onChange}
          project={project(networkAllowed)}
        />,
      );

      await waitFor(() =>
        expect(screen.getByRole("combobox", { name: "Desktop network access" })).toHaveTextContent(
          "Allowed",
        ),
      );
      await user.click(screen.getByRole("combobox", { name: "How long a desktop may sit unused" }));
      await user.click(await screen.findByRole("option", { name: "30 minutes" }));
      await user.click(screen.getByRole("button", { name: "Save recipe" }));

      expect(onChange).toHaveBeenLastCalledWith({
        ...networkAllowed,
        idleMinutes: 30,
        network: "allow",
      });

      await user.click(screen.getByRole("combobox", { name: "Desktop network access" }));
      await user.click(await screen.findByRole("option", { name: "None (offline)" }));
      await user.click(screen.getByRole("button", { name: "Save recipe" }));
      expect(onChange).toHaveBeenLastCalledWith({
        ...networkAllowed,
        idleMinutes: 30,
        network: "none",
      });
    });

    it("requires an explicit network change instead of silently turning off network when switching to an incompatible provider", async () => {
      const user = userEvent.setup();
      const onChange = vi.fn(async () => true);
      const networkAllowed = decodeDesktopRecipe({
        ...savedRecipe,
        credentialRef: "80000000-0000-4000-8000-0000000000c1",
        hourlyCostUsdCents: 125,
        network: "allow",
      });
      const request = vi.fn<DesktopPaneClient["request"]>(async (asked) =>
        decodeDesktopPaneAnswer(
          asked.kind === "recipe-key"
            ? { status: "recipe-key", key: "saved", store: "available" }
            : { status: "recipe-providers", providers: [cloud, spaces] },
        ),
      );
      render(
        <ProjectDesktopRecipeSection
          client={{ request }}
          onChange={onChange}
          project={project(networkAllowed)}
        />,
      );

      await waitFor(() =>
        expect(screen.getByRole("combobox", { name: "Desktop provider" })).toHaveTextContent(
          "Cloud desktops",
        ),
      );
      await user.click(screen.getByRole("combobox", { name: "Desktop provider" }));
      await user.click(await screen.findByRole("option", { name: "Spaces" }));

      expect(
        screen.getByText(/Spaces does not support network access\. Change Network to None/),
      ).toBeTruthy();
      expect(screen.getByRole("button", { name: "Save recipe" })).toBeDisabled();

      await user.click(screen.getByRole("combobox", { name: "Desktop network access" }));
      await user.click(await screen.findByRole("option", { name: "None (offline)" }));
      expect(screen.getByRole("button", { name: "Save recipe" })).toBeEnabled();
      await user.click(screen.getByRole("button", { name: "Save recipe" }));
      expect(onChange).toHaveBeenCalledWith({
        providerId: "spaces.example",
        placementId: "this-machine",
        screen: { width: 1280, height: 800 },
        network: "none",
        leaseMinutes: 30,
        maximumLeaseMinutes: 240,
        idleMinutes: 15,
      });
    });
  });
});
