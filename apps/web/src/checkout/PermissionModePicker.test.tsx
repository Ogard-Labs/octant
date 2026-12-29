import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ContextClient } from "@octant/client-runtime/context-client";
import type { SandboxRestrictionsClient } from "@octant/client-runtime/sandbox-restrictions-client";
import type { PickerGroup } from "@octant/domain";
import { decodeContextSubjectRef, type ProviderInstanceId } from "@octant/contracts";
import { decodeSandboxRestrictionsSnapshot } from "@octant/contracts/sandbox-policy";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  WINDOWS_STRICT_REFUSAL,
  windowsStrictRuntimeRefusal,
} from "@octant/domain/guardrail-policy";
import { HostPlatformContext } from "../platform";
import {
  PermissionModePicker,
  runningTurnKeepsNarrowerMode,
  threadKeepsFullAccessSandbox,
  WINDOWS_PROVIDER_APPROVALS_DETAIL,
} from "./PermissionModePicker";
import { GuardrailDefaultsContext } from "./GuardrailLevelIndicator";
import { TaskAccessContext } from "./TaskAccessContext";

afterEach(cleanup);

const group = (id: string, driverKind: string) =>
  ({ instance: { id, driverKind } }) as unknown as PickerGroup;

/** A host that answers a thread's Strict value, and where it comes from, as given. */
function hostSaying(strict: boolean, strictSource: "thread" | "project" | "settings" | "default") {
  const subject = decodeContextSubjectRef({
    aggregateType: "thread.checkout",
    aggregateId: "82000000-0000-4000-8000-000000000040",
  });
  const sandboxRestrictionsClient: SandboxRestrictionsClient = {
    settings: async (scope) =>
      decodeSandboxRestrictionsSnapshot({
        kind: "sandbox-restrictions",
        scope,
        version: 1,
        source: "settings",
        inherited: true,
        running: false,
        strict,
        strictSource,
        summary: "Sandbox restrictions",
        limitations: [],
        denials: [],
        capabilities: {
          folders: true,
          protectedPaths: true,
          isolatedCredentials: true,
          blockedHostServices: true,
        },
      }),
    change: vi.fn<SandboxRestrictionsClient["change"]>(),
  };
  return { client: {} as ContextClient, sandboxRestrictionsClient, subject };
}

describe("the Access menu", () => {
  it("shows a level above the Project's highest as unavailable and says why, in that Project only", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const limitedProject = "80000000-0000-4000-8000-000000000001";
    const menu = (projectId: string) => (
      <GuardrailDefaultsContext.Provider
        value={{
          code: "ask-first",
          work: "ask-first",
          projectModes: new Map(),
          projectLimits: new Map([[limitedProject, "no-full-access"]]),
        }}
      >
        <PermissionModePicker
          autoSupported
          onChange={onChange}
          value="ask-first"
          warningScope={{ projectId }}
        />
      </GuardrailDefaultsContext.Provider>
    );
    const rendered = render(menu(limitedProject));
    await user.click(screen.getByRole("button", { name: "Access: Ask first" }));
    const full = await screen.findByRole("menuitemradio", { name: "Full access" });
    expect(full).toHaveAttribute("aria-disabled", "true");
    expect(full).toHaveTextContent("Above this Project's highest level");
    expect(screen.getByRole("menuitemradio", { name: /^Auto/ })).not.toHaveAttribute(
      "aria-disabled",
      "true",
    );
    await user.click(full);
    expect(onChange).not.toHaveBeenCalled();

    rendered.unmount();
    render(menu("80000000-0000-4000-8000-000000000002"));
    await user.click(screen.getByRole("button", { name: "Access: Ask first" }));
    expect(await screen.findByRole("menuitemradio", { name: "Full access" })).not.toHaveTextContent(
      "Above this Project's highest level",
    );
  });

  it("lists each mode as a two-line choice card with a leading icon and marks the chosen mode", async () => {
    const user = userEvent.setup();
    render(<PermissionModePicker autoSupported onChange={() => undefined} value="ask-first" />);
    const trigger = screen.getByRole("button", { name: "Access: Ask first" });
    trigger.focus();
    await user.keyboard("{Enter}");
    // The caption names the modes without being one of the menu's items, so
    // a menu opened from the keyboard still starts on the chosen mode.
    const modes = await screen.findByRole("group", { name: "Access" });
    expect(screen.queryByRole("menuitem", { name: "Access" })).toBeNull();
    await waitFor(() =>
      expect(screen.getByRole("menuitemradio", { name: "Ask first" })).toHaveFocus(),
    );

    const rows = within(modes).getAllByRole("menuitemradio");
    expect(rows.map((row) => row.getAttribute("aria-checked"))).toEqual([
      "false",
      "true",
      "false",
      "false",
      "false",
    ]);
    const described = [
      ["Auto Recommended", "The provider's own reviewer approves"],
      ["Ask first", "You approve each command and edit"],
      ["Accept edits", "Edits go through, asks before some commands"],
      ["Plan", "Reads only: no commands or edits"],
      ["Full access", "Nothing is asked. No sandbox, still recorded"],
    ];
    rows.forEach((row, index) => {
      const [name, description] = described[index] ?? [];
      expect(row).toHaveAccessibleName(name);
      expect(row).toHaveAccessibleDescription(description);
      // Every mode card leads with a semantic icon; only the chosen mode adds
      // the trailing check indicator.
      expect(row.querySelector("svg")).not.toBeNull();
      expect(row.querySelector(".octant-menu__indicator svg") !== null).toBe(
        row.getAttribute("aria-checked") === "true",
      );
    });
  });

  it("draws Strict as a switch that writes on, off and the Project's preference as before", async () => {
    const onStrictChange = vi.fn();
    const picker = (strict: boolean) => (
      <PermissionModePicker
        autoSupported
        onChange={() => undefined}
        onStrictChange={onStrictChange}
        strict={strict}
        value="ask-first"
      />
    );
    const { rerender } = render(picker(false));
    await userEvent.click(screen.getByRole("button", { name: /^Access:/ }));
    const strict = await screen.findByRole("menuitemcheckbox", { name: "Strict" });
    const track = strict.querySelector('[data-slot="switch"]');
    expect(strict).toHaveAttribute("aria-checked", "false");
    expect(track).toHaveAttribute("data-unchecked");
    expect(track?.querySelector('[data-slot="switch-thumb"]')).not.toBeNull();
    expect(strict.querySelector("svg")).toBeNull();

    await userEvent.click(strict);
    expect(onStrictChange).toHaveBeenLastCalledWith(true);
    rerender(picker(true));
    // Turning the switch over leaves the menu open on it.
    const on = screen.getByRole("menuitemcheckbox", { name: "Strict" });
    expect(on).toHaveAttribute("aria-checked", "true");
    expect(on.querySelector('[data-slot="switch"]')).toHaveAttribute("data-checked");
    await userEvent.click(on);
    expect(onStrictChange).toHaveBeenLastCalledWith(false);

    await userEvent.click(
      screen.getByRole("menuitem", { name: "Follow the Project’s Strict setting" }),
    );
    expect(onStrictChange).toHaveBeenLastCalledWith("inherit");
  });

  it("says under Strict where its value comes from once the host has said", async () => {
    render(
      <TaskAccessContext value={hostSaying(true, "project")}>
        <PermissionModePicker
          autoSupported
          onChange={() => undefined}
          onStrictChange={() => undefined}
          strict={false}
          value="ask-first"
        />
      </TaskAccessContext>,
    );
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /^Access:/ })).toHaveAccessibleName(
        "Access: Ask first · Strict",
      ),
    );
    await userEvent.click(screen.getByRole("button", { name: /^Access:/ }));
    expect(
      await screen.findByRole("menuitemcheckbox", { name: "Strict" }),
    ).toHaveAccessibleDescription("From this Project");
  });

  it("offers the Project's Strict preference only while the thread sets its own", async () => {
    const picker = (source: "thread" | "project") => (
      <TaskAccessContext value={hostSaying(true, source)}>
        <PermissionModePicker
          autoSupported
          onChange={() => undefined}
          onStrictChange={() => undefined}
          strict
          value="ask-first"
        />
      </TaskAccessContext>
    );
    const { unmount } = render(picker("project"));
    await userEvent.click(screen.getByRole("button", { name: /^Access:/ }));
    expect(
      await screen.findByRole("menuitemcheckbox", { name: "Strict" }),
    ).toHaveAccessibleDescription("From this Project");
    expect(
      screen.queryByRole("menuitem", { name: "Follow the Project’s Strict setting" }),
    ).toBeNull();
    unmount();

    render(picker("thread"));
    await userEvent.click(screen.getByRole("button", { name: /^Access:/ }));
    expect(
      await screen.findByRole("menuitemcheckbox", { name: "Strict" }),
    ).toHaveAccessibleDescription("Set for this thread");
    expect(
      screen.getByRole("menuitem", { name: "Follow the Project’s Strict setting" }),
    ).toBeInTheDocument();
  });
});

describe("the approval control", () => {
  it("shows the current mode's icon, label, and chevron while keeping its accessible name and tooltip", async () => {
    render(
      <PermissionModePicker autoSupported={false} onChange={() => undefined} value="ask-first" />,
    );
    const trigger = screen.getByRole("button", { name: "Access: Ask first" });
    expect(trigger).toHaveTextContent("Ask first");
    expect(trigger.querySelectorAll("svg")).toHaveLength(2);
    expect(trigger.getAttribute("title")).toMatch(/^Access: Ask first\./);
    expect(trigger).toHaveAccessibleDescription("You approve each command and edit");
    await userEvent.click(trigger);
    expect(await screen.findAllByRole("menuitemradio")).toHaveLength(5);
  });

  it("opens in Octant's own menu in the desktop app, not the system's, so each mode keeps its line of detail", async () => {
    const popup = vi.fn(async () => ({ kind: "dismissed" }));
    Object.defineProperty(window, "octantHost", {
      configurable: true,
      value: { popupNativeMenu: popup },
    });
    try {
      render(<PermissionModePicker autoSupported onChange={() => undefined} value="ask-first" />);
      await userEvent.click(screen.getByRole("button", { name: "Access: Ask first" }));
      expect(await screen.findAllByRole("menuitemradio")).toHaveLength(5);
      expect(screen.getByRole("menuitemradio", { name: "Plan" })).toHaveAccessibleDescription(
        "Reads only: no commands or edits",
      );
      expect(popup).not.toHaveBeenCalled();
    } finally {
      Reflect.deleteProperty(window, "octantHost");
    }
  });

  it("opens the Access menu when triggered from a Plan-mode pane without switching mode automatically", async () => {
    const onChange = vi.fn();
    let openMenu: (() => void) | undefined;
    render(
      <div>
        <button onClick={() => openMenu?.()} type="button">
          Change access
        </button>
        <PermissionModePicker
          autoSupported
          onChange={onChange}
          onRegisterOpener={(open) => {
            openMenu = open;
          }}
          value="plan"
        />
      </div>,
    );

    expect(screen.queryByRole("menuitemradio", { name: "Ask first" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Change access" }));
    expect(await screen.findByRole("menuitemradio", { name: "Ask first" })).toBeVisible();
    expect(onChange).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("menuitemradio", { name: "Ask first" }));
    expect(onChange).toHaveBeenCalledWith("ask-first");
  });
});

describe("the mode control's state at a glance", () => {
  it("labels every mode beside its distinct icon and includes Strict when active", () => {
    const { rerender } = render(
      <PermissionModePicker autoSupported onChange={() => undefined} value="ask-first" />,
    );
    const icons = new Set<string>();
    const expectedLabels = {
      "ask-first": "Ask first",
      "accept-edits": "Accept edits",
      plan: "Plan",
      auto: "Auto",
    } as const;
    for (const mode of ["ask-first", "accept-edits", "plan", "auto"] as const) {
      rerender(<PermissionModePicker autoSupported onChange={() => undefined} value={mode} />);
      const trigger = screen.getByRole("button", { name: /^Access:/ });
      expect(trigger).toHaveTextContent(expectedLabels[mode]);
      icons.add(trigger.querySelector("svg")?.getAttribute("class") ?? "");
    }
    expect(icons.size).toBe(4);
    rerender(<PermissionModePicker autoSupported onChange={() => undefined} value="full-access" />);
    const full = screen.getByRole("button", { name: "Access: Full access" });
    expect(full).toHaveTextContent("Full access");
    expect(full).toBeVisible();
    rerender(
      <PermissionModePicker
        autoSupported
        strict
        onChange={() => undefined}
        onStrictChange={() => undefined}
        value="full-access"
      />,
    );
    expect(screen.getByRole("button", { name: "Access: Full access · Strict" })).toHaveTextContent(
      "Full access · Strict",
    );
    rerender(<PermissionModePicker autoSupported onChange={() => undefined} value="plan" />);
    expect(screen.getByRole("button", { name: "Access: Plan" })).toHaveTextContent("Plan");
  });
});

describe("the sandbox at Full access in the mode picker", () => {
  it("offers Strict under Full access and saves the choice", async () => {
    const onStrictChange = vi.fn();
    render(
      <PermissionModePicker
        autoSupported
        onChange={() => undefined}
        onStrictChange={onStrictChange}
        strict={false}
        fullAccessSandboxSupported
        value="full-access"
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: /^Access:/ }));
    await userEvent.click(await screen.findByRole("menuitemcheckbox", { name: /Strict/ }));
    expect(onStrictChange).toHaveBeenCalledWith(true);
  });

  it("names a sandboxed Full access thread on the trigger", () => {
    render(
      <PermissionModePicker
        autoSupported
        onChange={() => undefined}
        onStrictChange={() => undefined}
        strict
        value="full-access"
      />,
    );
    expect(screen.getByRole("button", { name: /^Access:/ })).toHaveAccessibleName(
      "Access: Full access · Strict",
    );
  });

  it("keeps the choice listed but disabled, with the reason, on a provider that cannot keep it", async () => {
    render(
      <PermissionModePicker
        autoSupported
        onChange={() => undefined}
        onStrictChange={() => undefined}
        fullAccessSandboxSupported={false}
        value="full-access"
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: /^Access:/ }));
    const item = await screen.findByRole("menuitemcheckbox", { name: /Strict/ });
    expect(item).toHaveAttribute("aria-disabled", "true");
    expect(item).toHaveTextContent(
      "Strict at Full access needs Claude, Codex or an Octant model. Choose one to turn it on.",
    );
  });

  it("lets an inherited sandbox be turned off on a provider that cannot keep it", async () => {
    const onStrictChange = vi.fn();
    render(
      <PermissionModePicker
        autoSupported
        onChange={() => undefined}
        onStrictChange={onStrictChange}
        strict
        fullAccessSandboxSupported={false}
        value="full-access"
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: /^Access:/ }));
    const item = await screen.findByRole("menuitemcheckbox", { name: /Strict/ });
    expect(item).not.toHaveAttribute("aria-disabled", "true");
    await userEvent.click(item);
    expect(onStrictChange).toHaveBeenCalledWith(false);
  });

  it("names retained legacy protection and offers explicit migration to Strict", async () => {
    const onStrictChange = vi.fn();
    render(
      <PermissionModePicker
        autoSupported
        strict
        legacyStrict
        value="full-access"
        onChange={() => undefined}
        onStrictChange={onStrictChange}
      />,
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Access: Full access · Legacy sandbox" }),
    );
    await userEvent.click(
      await screen.findByRole("menuitem", {
        name: "Replace the legacy sandbox with Strict",
      }),
    );
    expect(onStrictChange).toHaveBeenCalledWith(true);
  });

  it("changes Strict below Full access without changing the access level", async () => {
    const onStrictChange = vi.fn();
    const onChange = vi.fn();
    render(
      <PermissionModePicker
        autoSupported
        onChange={onChange}
        onStrictChange={onStrictChange}
        value="ask-first"
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: /^Access:/ }));
    await screen.findByRole("menuitemradio", { name: /Full access/ });
    await userEvent.click(screen.getByRole("menuitemcheckbox", { name: /Strict/ }));
    expect(onStrictChange).toHaveBeenCalledWith(true);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("reads Claude, Codex and Octant Harness models as able to keep the sandbox, and others or unknowns as not", () => {
    const groups = [group("codex", "codex"), group("claude", "claude"), group("local", "ollama")];
    const keeps = (id: string) => threadKeepsFullAccessSandbox(groups, id as ProviderInstanceId);
    expect(keeps("codex")).toBe(true);
    expect(keeps("local")).toBe(true);
    expect(keeps("claude")).toBe(true);
    expect(keeps("missing")).toBe(false);
  });
});

describe("a wider mode picked while a turn runs", () => {
  it("says in the mode's tooltip that it applies from the next message, only while a narrower turn runs", () => {
    const keeps = (
      turnRunning: boolean,
      turnPolicy: "approval-gated" | "full-access" | undefined,
    ) => runningTurnKeepsNarrowerMode({ turnRunning, turnPolicy, threadPolicy: "full-access" });
    expect(keeps(true, "approval-gated")).toBe(true);
    expect(keeps(true, "full-access")).toBe(false);
    expect(keeps(false, "approval-gated")).toBe(false);
    expect(keeps(true, undefined)).toBe(false);
    expect(
      runningTurnKeepsNarrowerMode({
        turnRunning: true,
        turnPolicy: "full-access",
        threadPolicy: "plan",
      }),
    ).toBe(false);

    render(
      <PermissionModePicker
        appliesFromNextMessage
        autoSupported
        onChange={() => undefined}
        value="full-access"
      />,
    );
    const trigger = screen.getByRole("button", { name: "Access: Full access" });
    expect(trigger.getAttribute("title")).toMatch(/Full access applies from your next message\.$/);
    expect(trigger).toHaveAccessibleDescription(/Full access applies from your next message\.$/);
  });
});

describe("the mode picker on a Windows host", () => {
  it("offers every level outside Strict, says the provider's own approvals decide below Full access, and warns once before the first Full access pick", async () => {
    const onChange = vi.fn();
    render(
      <HostPlatformContext.Provider value="win32">
        <PermissionModePicker
          autoSupported
          onChange={onChange}
          strict={false}
          value="ask-first"
          warningScope={{ projectId: `windows-${Math.random()}` }}
        />
      </HostPlatformContext.Provider>,
    );
    await userEvent.click(screen.getByRole("button", { name: /^Access:/ }));
    for (const name of [/^Auto/, /^Ask first/, /^Accept edits/, /^Plan/]) {
      const item = await screen.findByRole("menuitemradio", { name });
      expect(item).not.toHaveAttribute("aria-disabled", "true");
      expect(item).toHaveAccessibleDescription(
        expect.stringContaining(WINDOWS_PROVIDER_APPROVALS_DETAIL),
      );
    }
    const full = screen.getByRole("menuitemradio", { name: /^Full access/ });
    expect(full).not.toHaveAttribute("aria-disabled", "true");
    await userEvent.click(full);
    expect(await screen.findByRole("dialog", { name: "Use Full access?" })).toBeVisible();
    expect(onChange).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Use Full access" }));
    expect(onChange).toHaveBeenCalledWith("full-access");
  });

  it("admits Full access under Strict for Codex on Windows while keeping lower levels and unverified runtimes unavailable by name", async () => {
    const onStrictChange = vi.fn();
    const { rerender } = render(
      <HostPlatformContext.Provider value="win32">
        <PermissionModePicker
          autoSupported
          driverKind="codex"
          onChange={() => undefined}
          onStrictChange={onStrictChange}
          strict={false}
          value="full-access"
          warningScope={{ projectId: `windows-codex-${Math.random()}` }}
        />
      </HostPlatformContext.Provider>,
    );
    await userEvent.click(screen.getByRole("button", { name: /^Access:/ }));
    const strictCheckbox = await screen.findByRole("menuitemcheckbox", { name: /^Strict/ });
    expect(strictCheckbox).not.toHaveAttribute("aria-disabled", "true");
    expect(strictCheckbox).toHaveTextContent("Codex's own Windows sandbox");
    await userEvent.click(strictCheckbox);
    expect(onStrictChange).toHaveBeenCalledWith(true);

    rerender(
      <HostPlatformContext.Provider value="win32">
        <PermissionModePicker
          autoSupported
          driverKind="codex"
          onChange={() => undefined}
          onStrictChange={onStrictChange}
          strict
          value="full-access"
          warningScope={{ projectId: `windows-codex-strict-${Math.random()}` }}
        />
      </HostPlatformContext.Provider>,
    );
    expect(await screen.findByRole("menuitemradio", { name: /^Full access/ })).not.toHaveAttribute(
      "aria-disabled",
      "true",
    );
    for (const name of [/^Auto/, /^Ask first/, /^Accept edits/, /^Plan/]) {
      const item = await screen.findByRole("menuitemradio", { name });
      expect(item).toHaveAttribute("aria-disabled", "true");
      expect(item).toHaveAccessibleDescription(WINDOWS_STRICT_REFUSAL);
    }

    rerender(
      <HostPlatformContext.Provider value="win32">
        <PermissionModePicker
          autoSupported
          driverKind="claude"
          onChange={() => undefined}
          onStrictChange={onStrictChange}
          strict
          value="full-access"
          warningScope={{ projectId: `windows-claude-${Math.random()}` }}
        />
      </HostPlatformContext.Provider>,
    );
    const claudeFull = await screen.findByRole("menuitemradio", { name: /^Full access/ });
    expect(claudeFull).toHaveAttribute("aria-disabled", "true");
    expect(claudeFull).toHaveAccessibleDescription(windowsStrictRuntimeRefusal("claude"));
  });

  it("keeps every level available on a Mac host", async () => {
    render(
      <HostPlatformContext.Provider value="darwin">
        <PermissionModePicker autoSupported onChange={() => undefined} value="ask-first" />
      </HostPlatformContext.Provider>,
    );
    await userEvent.click(screen.getByRole("button", { name: /^Access:/ }));
    expect(await screen.findByRole("menuitemradio", { name: /^Plan/ })).not.toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });
});

describe("Strict in the mode picker", () => {
  it("offers Strict at every mode, states its trade-off, and saves the choice", async () => {
    const onStrictChange = vi.fn();
    render(
      <PermissionModePicker
        autoSupported
        onChange={() => undefined}
        onStrictChange={onStrictChange}
        strict={false}
        value="ask-first"
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: /^Access:/ }));
    const strict = await screen.findByRole("menuitemcheckbox", { name: /^Strict/ });
    expect(strict).toHaveAccessibleDescription("Octant's own limits on top of the provider's.");
    await userEvent.click(strict);
    expect(onStrictChange).toHaveBeenCalledWith(true);
  });

  it("sets the switches apart from the modes with one separator, so Strict does not read as another mode", async () => {
    render(
      <PermissionModePicker
        autoSupported
        onChange={() => undefined}
        onStrictChange={() => undefined}
        strict={false}
        value="ask-first"
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: /^Access:/ }));
    const strict = await screen.findByRole("menuitemcheckbox", { name: /^Strict/ });
    const menu = screen.getByRole("menu");
    const separator = menu.querySelector('[role="separator"]');
    expect(separator).not.toBeNull();
    const lastMode = menu.querySelectorAll('[role="menuitemradio"]');
    expect(
      separator!.compareDocumentPosition(lastMode[lastMode.length - 1]!) &
        Node.DOCUMENT_POSITION_PRECEDING,
    ).toBeTruthy();
    expect(
      separator!.compareDocumentPosition(strict) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });
});
