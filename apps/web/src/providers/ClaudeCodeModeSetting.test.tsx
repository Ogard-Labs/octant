import { decodeProviderInstance, type ClaudeProviderInstance } from "@octant/contracts";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ClaudeCodeModeSetting } from "./ClaudeCodeModeSetting";

function claude(configuration: Record<string, unknown> = {}): ClaudeProviderInstance {
  const instance = decodeProviderInstance({
    id: "80000000-0000-4000-8000-000000000902",
    displayName: "Claude personal",
    driverKind: "claude",
    configuration: {
      kind: "claude-agent-sdk",
      binaryPath: "/opt/homebrew/bin/claude",
      authentication: "subscription",
      ...configuration,
    },
    enabled: true,
    environmentPolicy: "inherit-host",
    version: 3,
    createdAt: "2026-12-09T10:00:00.000Z",
    updatedAt: "2026-12-09T10:00:00.000Z",
  });
  if (instance.driverKind !== "claude") throw new Error("expected a Claude account");
  return instance;
}

const label = "Enable Claude Code Mode for Claude personal";
const warning = /Code Mode is experimental/;

function rowOf(control: HTMLElement): HTMLElement | null {
  return control.closest("[data-testid='setting-row']");
}

describe("Enable Claude Code Mode", () => {
  it("starts off, warns under the switch about experimental status, unsandboxed REPL execution, and resume lock-in", () => {
    render(
      <ClaudeCodeModeSetting
        disabled={false}
        instance={claude()}
        observed={{ detectedVersion: "2.1.339" }}
        onChange={vi.fn(async () => true)}
      />,
    );
    const toggle = screen.getByRole("switch", { name: label });
    expect(toggle).not.toBeChecked();
    expect(screen.getByText(warning)).toBeVisible();
    expect(screen.getByText(/outside the command sandbox/)).toBeVisible();
    expect(screen.getByText(/resuming a Code Mode session with Code Mode off/)).toBeVisible();
    expect(toggle).toHaveAccessibleDescription(warning);
  });

  it("asks before enabling, repeating the warning, and stays off when the person cancels", async () => {
    const onChange = vi.fn(async () => true);
    render(
      <ClaudeCodeModeSetting
        disabled={false}
        instance={claude({ authentication: "api-key" })}
        observed={{ detectedVersion: "2.1.330" }}
        onChange={onChange}
      />,
    );
    await userEvent.click(screen.getByRole("switch", { name: label }));
    const dialog = await screen.findByRole("dialog", { name: /Enable Claude Code Mode/ });
    expect(dialog).toHaveTextContent(warning);
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();

    await userEvent.click(screen.getByRole("switch", { name: label }));
    await userEvent.click(await screen.findByRole("button", { name: "Enable Claude Code Mode" }));
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it("turns off at once, without a dialog", async () => {
    const onChange = vi.fn(async () => true);
    render(
      <ClaudeCodeModeSetting
        disabled={false}
        instance={claude({ codeMode: true })}
        onChange={onChange}
      />,
    );
    const toggle = screen.getByRole("switch", { name: label });
    expect(toggle).toBeChecked();
    await userEvent.click(toggle);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(onChange).toHaveBeenCalledWith(false);
  });

  it("cannot be enabled for a gateway account, an older CLI, or a prerelease of 2.1.330, and says why", async () => {
    const onChange = vi.fn(async () => true);
    const { unmount } = render(
      <ClaudeCodeModeSetting
        disabled={false}
        instance={claude({
          authentication: "gateway",
          gatewayBaseUrl: "https://gateway.example.com/anthropic",
        })}
        onChange={onChange}
      />,
    );
    const gatewayToggle = screen.getByRole("switch", { name: label });
    expect(gatewayToggle).toHaveAttribute("aria-disabled", "true");
    expect(rowOf(gatewayToggle)).toHaveTextContent(/does not work through a gateway account/);
    await userEvent.click(gatewayToggle);
    unmount();

    for (const version of ["2.1.329", "2.1.330-beta.1"]) {
      const rendered = render(
        <ClaudeCodeModeSetting
          disabled={false}
          instance={claude()}
          observed={{ detectedVersion: version }}
          onChange={onChange}
        />,
      );
      const oldCliToggle = screen.getByRole("switch", { name: label });
      expect(oldCliToggle).toHaveAttribute("aria-disabled", "true");
      expect(rowOf(oldCliToggle)).toHaveTextContent(
        new RegExp(
          `needs Claude Code 2\\.1\\.330 or later \\(installed: ${version.replace(".", "\\.")}\\)`,
        ),
      );
      await userEvent.click(oldCliToggle);
      rendered.unmount();
    }
    expect(onChange).not.toHaveBeenCalled();

    render(
      <ClaudeCodeModeSetting
        disabled={false}
        instance={claude()}
        observed={{ detectedVersion: "2.1.331-beta.1" }}
        onChange={onChange}
      />,
    );
    expect(screen.getByRole("switch", { name: label })).not.toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });
});
