import { SHELL_SETTINGS_PATH, type ShellSettings } from "@octant/contracts";
import { defaultShellSettings } from "@octant/domain";
import { defaultOctantHarnessSettings } from "@octant/domain/octant-harness-policy";
import { render, screen, waitFor } from "@testing-library/react";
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

  it("says why a change was not taken, and leaves the switch where it was", async () => {
    const user = userEvent.setup();
    const { refresh } = pairedComputer({ refuses: 409 });
    await user.click(await ownSwitch());
    expect(
      await screen.findByText(
        "Settings changed on that computer. Reload them before trying again.",
      ),
    ).toBeVisible();
    expect(await ownSwitch()).toBeChecked();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("still manages its endpoints when its settings can't be read", async () => {
    pairedComputer({ settingsUnreadable: true });
    expect(await screen.findByText("Could not read settings from that computer.")).toBeVisible();
    expect(screen.getByRole("link", { name: /^Gateway,/ })).toBeVisible();
    expect(screen.queryByRole("switch", { name: "Use Octant Harness" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Limits" })).toBeNull();
  });

  it("offers no switch on a computer older than it", async () => {
    pairedComputer({ settings: defaultShellSettings() });
    expect(await screen.findByRole("link", { name: /^Gateway,/ })).toBeVisible();
    expect(screen.queryByRole("switch", { name: "Use Octant Harness" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Tools" })).toBeNull();
  });
});
