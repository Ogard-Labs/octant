import { SHELL_SETTINGS_PATH, type ShellSettings } from "@octant/contracts";
import { defaultShellSettings } from "@octant/domain";
import { defaultOctantHarnessSettings } from "@octant/domain/octant-harness-policy";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { harnessProviders } from "../settings/harness/harness.test-support";
import { RemoteHarnessSettings } from "./RemoteHarnessSettings";

/** A paired computer that answers for its settings and holds the harness's other parts. */
function pairedComputer(
  input: {
    readonly settings?: ShellSettings;
    /** What a change of its settings answers, when it isn't taken. */
    readonly refuses?: number;
    readonly settingsUnreadable?: true;
  } = {},
) {
  let held = input.settings ?? {
    ...defaultShellSettings(),
    octantHarness: defaultOctantHarnessSettings(true),
  };
  let version = 4;
  const saved = vi.fn();
  const fetch = vi.fn(async (address: RequestInfo | URL, init?: RequestInit) => {
    const { pathname } = new URL(String(address));
    if (pathname === SHELL_SETTINGS_PATH) {
      if (input.settingsUnreadable === true) return new Response("", { status: 503 });
      if (init?.method === "POST") {
        const asked = JSON.parse(String(init.body)) as {
          readonly expectedVersion: number;
          readonly settings: ShellSettings;
        };
        saved(asked);
        // The answer takes its time, as one from another computer does.
        await new Promise((resolve) => setTimeout(resolve, 5));
        if (input.refuses !== undefined) return new Response("", { status: input.refuses });
        held = asked.settings;
        version += 1;
      }
      return Response.json({ settings: held, version });
    }
    if (pathname === "/api/blocked-tools") {
      return Response.json({
        kind: "blocked-tools-settings",
        tools: [],
        harnessTools: [],
        version: 0,
      });
    }
    if (pathname === "/api/octant-instructions/commands") {
      return Response.json({
        kind: "harness-instructions",
        instructions: "Answer in Norwegian.",
        version: 1,
        canChange: true,
      });
    }
    return new Response("", { status: 404 });
  });
  const providers = harnessProviders();
  render(
    <RemoteHarnessSettings
      discoveryController={undefined}
      externalUrlHost={undefined}
      keyHost={null}
      port={{
        baseUrl: "https://studio.example",
        fetch: fetch as unknown as typeof globalThis.fetch,
        windowCapability: "",
      }}
      providerController={providers.controller}
      providerDeviceSignIn={null}
      providerOAuth={vi.fn(async () => undefined)}
    />,
  );
  return { ...providers, saved };
}

const ownSwitch = () => screen.findByRole("switch", { name: "Use Octant Harness" });
const row = (name: string) => screen.getByRole("group", { name: `${name} setting` });
const limit = (name: string) => screen.findByRole("spinbutton", { name });
/** What each save asked for, of the harness's own settings. */
const asked = (saved: ReturnType<typeof vi.fn>) =>
  saved.mock.calls.map(
    ([sent]) => (sent as { readonly settings: ShellSettings }).settings.octantHarness,
  );

describe("Octant Harness on a paired computer", () => {
  it("shows that computer's switch, endpoints, text and tools", async () => {
    pairedComputer();
    expect(await ownSwitch()).toBeChecked();
    expect(screen.getByRole("link", { name: /^Gateway,/ })).toBeVisible();
    expect(
      await screen.findByRole("textbox", { name: "Instructions for Octant Harness" }),
    ).toHaveValue("Answer in Norwegian.");
    expect(await screen.findByRole("switch", { name: "Run commands" })).toBeChecked();
  });

  it("turns it off there, keeps the rest of that computer's settings, and reads its providers again", async () => {
    const user = userEvent.setup();
    const { saved, refresh } = pairedComputer();
    await user.click(await ownSwitch());

    await waitFor(() =>
      expect(screen.getByText(/Off: no thread or agent runs on it/)).toBeVisible(),
    );
    expect(saved).toHaveBeenCalledExactlyOnceWith({
      expectedVersion: 4,
      settings: {
        ...defaultShellSettings(),
        octantHarness: defaultOctantHarnessSettings(false),
      },
    });
    // What its endpoints may run follows the switch.
    await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
  });

  it("says by the switch why it was not taken, and leaves it where it was", async () => {
    const user = userEvent.setup();
    const { refresh } = pairedComputer({ refuses: 409 });
    await user.click(await ownSwitch());
    expect(await within(row("Use Octant Harness")).findByRole("alert")).toHaveTextContent(
      "Settings changed on that computer. Reload them before trying again.",
    );
    expect(await ownSwitch()).toBeChecked();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("saves the number a limit is left with, and none of those on the way to it", async () => {
    const user = userEvent.setup();
    const { saved } = pairedComputer();
    const seconds = await limit("Time for a command, in seconds");
    await user.clear(seconds);
    await user.type(seconds, "600");
    expect(saved).not.toHaveBeenCalled();
    await user.tab();
    // The next field takes the next number while the first is on its way.
    await user.click(await limit("Command output the model reads, in kilobytes"));
    await user.clear(await limit("Command output the model reads, in kilobytes"));
    await user.keyboard("48{Enter}");

    await waitFor(() => expect(saved).toHaveBeenCalledTimes(2));
    const before = defaultOctantHarnessSettings(true);
    expect(asked(saved)).toEqual([
      { ...before, commandSeconds: 600 },
      { ...before, commandSeconds: 600, commandOutputKilobytes: 48 },
    ]);
    expect(await limit("Command output the model reads, in kilobytes")).toHaveFocus();
  });

  it("takes the switch pressed as a limit is left", async () => {
    const user = userEvent.setup();
    const { saved } = pairedComputer();
    const tries = await limit("Tries when a service is busy");
    await user.clear(tries);
    await user.type(tries, "3");
    await user.click(await ownSwitch());
    await waitFor(() => expect(saved).toHaveBeenCalledTimes(2));
    expect(asked(saved).at(-1)).toEqual({
      ...defaultOctantHarnessSettings(false),
      requestTries: 3,
    });
  });

  it("says by the limit that it was not saved, and shows the computer's number again", async () => {
    const user = userEvent.setup();
    pairedComputer({ refuses: 500 });
    const tries = await limit("Tries when a service is busy");
    await user.clear(tries);
    await user.type(tries, "7");
    await user.tab();
    expect(await within(row("Tries when a service is busy")).findByRole("alert")).toHaveTextContent(
      "That computer did not save the setting.",
    );
    expect(tries).toHaveValue(5);
    // Once, where the change was made.
    expect(screen.getAllByText(/That computer did not save the setting/)).toHaveLength(1);
  });

  it("keeps what is typed on the page when the settings are read again", async () => {
    const user = userEvent.setup();
    pairedComputer({ refuses: 409 });
    const text = await screen.findByRole("textbox", { name: "Instructions for Octant Harness" });
    await user.type(text, " Be brief.");
    const tries = await limit("Tries when a service is busy");
    await user.clear(tries);
    await user.type(tries, "7{Enter}");

    await user.click(await screen.findByRole("button", { name: "Reload settings" }));
    await waitFor(() =>
      expect(within(row("Tries when a service is busy")).queryByRole("alert")).toBeNull(),
    );
    expect(text).toBeInTheDocument();
    expect(text).toHaveValue("Answer in Norwegian. Be brief.");
    // The button went with the reason, so the field it was about has the focus.
    expect(tries).toHaveFocus();
  });

  it("still manages its endpoints when its settings can't be read", async () => {
    const user = userEvent.setup();
    pairedComputer({ settingsUnreadable: true });
    expect(await screen.findByText("Could not read settings from that computer.")).toBeVisible();
    expect(screen.getByRole("link", { name: /^Gateway,/ })).toBeVisible();
    expect(screen.queryByRole("switch", { name: "Use Octant Harness" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Limits" })).toBeNull();

    const search = screen.getByRole("searchbox", { name: "Search models" });
    await user.type(search, "big");
    await user.click(screen.getByRole("button", { name: "Reload settings" }));
    expect(search).toBeInTheDocument();
    expect(await screen.findByText("Could not read settings from that computer.")).toBeVisible();
    expect(search).toHaveValue("big");
  });

  it("offers no switch on a computer older than it", async () => {
    pairedComputer({ settings: defaultShellSettings() });
    expect(await screen.findByRole("link", { name: /^Gateway,/ })).toBeVisible();
    expect(screen.queryByRole("switch", { name: "Use Octant Harness" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Tools" })).toBeNull();
  });
});
