import {
  decodeBlockedToolsSettings,
  type BlockedToolsResult,
  type BlockedToolsSettings as BlockedToolsSnapshot,
} from "@octant/contracts/blocked-tools";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { BLOCKED_TOOLS_FACT, BlockedToolsSettings } from "./BlockedToolsSettings";

function snapshot(
  tools: ReadonlyArray<unknown> = [],
  version = 0,
  harnessTools?: ReadonlyArray<string>,
): BlockedToolsSnapshot {
  return decodeBlockedToolsSettings({
    kind: "blocked-tools-settings",
    tools,
    ...(harnessTools === undefined ? {} : { harnessTools }),
    version,
  });
}

function client(initial: BlockedToolsSnapshot, answer?: () => BlockedToolsResult) {
  const change = vi.fn(
    async (): Promise<BlockedToolsResult> =>
      answer?.() ?? { kind: "blocked-tools-settings", settings: initial },
  );
  return { change, fake: { settings: vi.fn(async () => initial), change } };
}

describe("BlockedToolsSettings", () => {
  it("starts with nothing blocked and says what a block does", async () => {
    const { fake } = client(snapshot());
    render(<BlockedToolsSettings client={fake} focusedSetting="blocked-tools" />);
    const none = await screen.findByText("No tools are blocked.");
    expect(none).toBeVisible();
    // A link to the blocked tools lands on the line that stands in for them.
    await waitFor(() => expect(none.closest('[data-setting-id="blocked-tools"]')).toHaveFocus());
    expect(screen.getByText(BLOCKED_TOOLS_FACT)).toBeVisible();
  });

  it("blocks a tool for the chosen provider from the version it read, and lists it with its provider", async () => {
    const blocked = snapshot([{ provider: "claude", tool: "WebFetch" }], 1);
    const { fake, change } = client(snapshot(), () => ({
      kind: "blocked-tools-settings",
      settings: blocked,
    }));
    const user = userEvent.setup();
    render(<BlockedToolsSettings client={fake} />);
    await user.type(await screen.findByLabelText("Tool to block"), "WebFetch");
    await user.click(screen.getByRole("button", { name: "Block" }));
    expect(change).toHaveBeenCalledWith({
      kind: "set-provider-tool-blocked",
      provider: "claude",
      tool: "WebFetch",
      blocked: true,
      expectedVersion: 0,
    });
    expect(await screen.findByText("WebFetch")).toBeVisible();
    expect(screen.getByText("Claude Code · Blocked")).toBeVisible();
    expect(screen.getByLabelText("Tool to block")).toHaveValue("");
  });

  it("shows the host's refusal and keeps the draft when a provider cannot block the tool", async () => {
    const { fake } = client(snapshot(), () => ({
      kind: "blocked-tools-refused",
      reason: "unsupported",
      message: "Codex can block only shell, view_image, web_search and tools from MCP servers.",
    }));
    const user = userEvent.setup();
    render(<BlockedToolsSettings client={fake} />);
    await user.type(await screen.findByLabelText("Tool to block"), "apply_patch");
    await user.click(screen.getByRole("button", { name: "Block" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/tools from MCP servers\.$/);
    // The refusal is the field's own line.
    expect(screen.getByLabelText("Tool to block")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText("Tool to block")).toHaveAccessibleDescription(
      /tools from MCP servers\.$/,
    );
    expect(screen.getByLabelText("Tool to block")).toHaveValue("apply_patch");
  });

  it("says in words how to name a tool from an MCP server, and asks the host nothing", async () => {
    const { fake, change } = client(snapshot());
    const user = userEvent.setup();
    render(<BlockedToolsSettings client={fake} />);
    await user.type(await screen.findByLabelText("Tool to block"), "create issue");
    await user.click(screen.getByRole("button", { name: "Block" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "type the server's name, two underscores and the tool's name.",
    );
    expect(change).not.toHaveBeenCalled();
  });

  it.each([
    ["pi", "Pi"],
    ["oh-my-pi", "Oh My Pi"],
  ])("unblocks a listed tool for %s", async (provider, label) => {
    const { fake, change } = client(snapshot([{ provider, tool: "bash" }], 3), () => ({
      kind: "blocked-tools-settings",
      settings: snapshot([], 4),
    }));
    const user = userEvent.setup();
    render(<BlockedToolsSettings client={fake} />);
    await user.click(await screen.findByRole("button", { name: `Unblock bash for ${label}` }));
    expect(change).toHaveBeenCalledWith(
      expect.objectContaining({ provider, tool: "bash", blocked: false, expectedVersion: 3 }),
    );
    await waitFor(() => expect(screen.getByText("No tools are blocked.")).toBeVisible());
  });

  it("lists Octant Harness's tools with the others, and unblocks one", async () => {
    const claude = { provider: "claude", tool: "WebFetch" };
    const { fake, change } = client(snapshot([claude], 3, ["bash"]), () => ({
      kind: "blocked-tools-settings",
      settings: snapshot([claude], 4, []),
    }));
    const user = userEvent.setup();
    render(<BlockedToolsSettings client={fake} />);
    expect(await screen.findByText("Octant Harness · Blocked")).toBeVisible();
    expect(screen.getByText("Claude Code · Blocked")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Unblock bash for Octant Harness" }));
    expect(change).toHaveBeenCalledWith(
      expect.objectContaining({ provider: "octant-harness", tool: "bash", blocked: false }),
    );
    await waitFor(() =>
      expect(screen.queryByText("Octant Harness · Blocked")).not.toBeInTheDocument(),
    );
    expect(screen.getByText("Claude Code · Blocked")).toBeVisible();
  });

  it("offers Octant Harness only on a host that can block its tools", async () => {
    const user = userEvent.setup();
    const offered = async () => {
      await user.click(await screen.findByRole("combobox", { name: "Provider" }));
      await screen.findByRole("option", { name: "Claude Code" });
      return screen.getAllByRole("option").map((option) => option.textContent);
    };
    const older = render(<BlockedToolsSettings client={client(snapshot()).fake} />);
    expect(await offered()).toEqual(["Claude Code", "Codex", "OpenCode", "Pi", "Oh My Pi"]);
    older.unmount();

    render(<BlockedToolsSettings client={client(snapshot([], 0, [])).fake} />);
    expect(await offered()).toContain("Octant Harness");
  });

  it("says the list is set on the host where the window has no client for it", () => {
    render(<BlockedToolsSettings client={undefined} />);
    expect(screen.getByText("Blocked tools are set on the computer running Octant.")).toBeVisible();
  });
});
