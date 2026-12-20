import {
  decodeSandboxPolicy,
  decodeSandboxRestrictionsSnapshot,
  type SandboxRestrictionsScope,
} from "@octant/contracts/sandbox-policy";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { SandboxRestrictionsSettings, sandboxScopeLabel } from "./SandboxRestrictionsSettings";
const threadId = "74000000-0000-4000-8000-000000000001";
const projectId = "74000000-0000-4000-8000-000000000002";
const policy = decodeSandboxPolicy({
  schemaVersion: 1,
  revision: 2,
  filesystem: { readOnlyRoots: [], readWriteRoots: [], protectedPaths: [] },
  network: "existing-policy",
  hostServices: "blocked",
  credentials: "existing-policy",
});
function snapshot(scope: SandboxRestrictionsScope) {
  return decodeSandboxRestrictionsSnapshot({
    kind: "sandbox-restrictions",
    scope,
    version: 2,
    source: "project",
    policy,
    inherited: true,
    running: true,
    summary: "Writes: Project. Network: Safe networks.",
    limitations: ["Protected project paths are unsupported on this host."],
    capabilities: {
      folders: true,
      protectedPaths: false,
      isolatedCredentials: false,
      blockedHostServices: true,
    },
    denials: [
      {
        id: "74000000-0000-4000-8000-000000000003",
        threadId,
        projectId,
        code: "sandbox-write-denied",
        ruleId: "filesystem.allowedFolders",
        operation: "write",
        resource: "/shared/library",
        message: "Write access is blocked.",
        remedy: "Review the exact folder.",
        count: 3,
        grantable: true,
        dismissed: false,
      },
    ],
  });
}
function fixture() {
  const settings = vi.fn(async (scope: SandboxRestrictionsScope) => snapshot(scope));
  const change = vi.fn(async () => ({
    kind: "sandbox-restrictions-refused" as const,
    reason: "stale-version" as const,
    message: "Settings changed. Reload before saving.",
  }));
  return { settings, change };
}
describe("sandbox restrictions settings", () => {
  it("draws every setting row inside the section's card, as other Settings pages do", async () => {
    render(<SandboxRestrictionsSettings client={fixture()} />);
    await screen.findByText("Effective protection");
    const rows = screen.getAllByTestId("setting-row");
    expect(rows.length).toBeGreaterThan(2);
    for (const row of rows) expect(row.parentElement).toHaveClass("setgroup");
  });

  it("shows mixed active protection separately from the saved default", async () => {
    const client = fixture();
    client.settings.mockImplementation(async (scope) => ({
      ...snapshot(scope),
      strict: false,
      activeStrict: undefined,
      running: true,
      pending: true,
      summary: "Running work uses different admitted policies. Saved changes apply to new runs.",
    }));
    render(<SandboxRestrictionsSettings client={client} />);
    expect(
      await screen.findByText("Multiple running protection states · changes pending"),
    ).toBeVisible();
    expect(screen.getByText(/Running work uses different admitted policies/)).toBeVisible();
  });
  it("validates and saves an exact local service while blocking other ambient services", async () => {
    const client = fixture();
    const user = userEvent.setup();
    render(<SandboxRestrictionsSettings client={client} />);
    const input = await screen.findByRole("textbox", { name: "Local service address and port" });
    await user.type(input, "localhost:5173");
    await user.click(screen.getByRole("button", { name: "Add local service" }));
    expect(input).toHaveFocus();
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText(/Use 127.0.0.1:port/)).toBeVisible();
    await user.clear(input);
    await user.type(input, "127.0.0.1:5173");
    await user.click(screen.getByRole("button", { name: "Add local service" }));
    expect(screen.getByText("127.0.0.1:5173")).toBeVisible();
    expect(input).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "Save sandbox restrictions" }));
    expect(client.change).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "set-policy",
        policy: expect.objectContaining({
          hostServices: "blocked",
          localServices: [{ host: "127.0.0.1", port: 5173 }],
        }),
      }),
    );
    expect(
      await screen.findByText(
        "Settings changed. Reload before saving. Reload discards your draft.",
      ),
    ).toBeVisible();
    expect(screen.getByText("127.0.0.1:5173")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Remove local service 127.0.0.1:5173" }));
    expect(screen.queryByText("127.0.0.1:5173")).not.toBeInTheDocument();
  });
  it("names every scope on two lines at most, cutting a long session after a whole word", () => {
    expect(sandboxScopeLabel("Settings · Code")).toBe("Settings · Code");
    expect(sandboxScopeLabel("Session · repository")).toBe("Session · repository");
    expect(
      sandboxScopeLabel("Session · Keep the sidebar scroll position when switching modes."),
    ).toBe("Session · Keep the sidebar scroll…");
    expect(sandboxScopeLabel("Session · Supercalifragilisticexpialidocious and more")).toBe(
      "Session · Supercalifragilisticexpialido…",
    );
    // Two sessions that begin alike stay apart.
    expect(sandboxScopeLabel("Session · Fix the sidebar scroll jump")).not.toBe(
      sandboxScopeLabel("Session · Fix the dock tab order when a tool closes"),
    );
  });

  it("says why a folder is refused under its own field until the path changes", async () => {
    const user = userEvent.setup();
    render(<SandboxRestrictionsSettings client={fixture()} />);
    const input = await screen.findByRole("textbox", { name: "Allowed folder path" });
    await user.type(input, "shared/../library");
    await user.click(screen.getByRole("button", { name: "Add" }));
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAccessibleDescription(/Use an absolute folder path/);
    await user.type(input, "x");
    expect(input).toHaveAttribute("aria-invalid", "false");
    expect(screen.queryByText(/Use an absolute folder path/)).toBeNull();
  });

  it("opens the requested session, explains immutable turns and shows an exact exception before granting", async () => {
    const client = fixture();
    const user = userEvent.setup();
    render(
      <SandboxRestrictionsSettings
        client={client}
        scopes={[
          { id: threadId, label: "Session · Current task", scope: { kind: "session", threadId } },
        ]}
        initialScope={{ kind: "session", threadId }}
      />,
    );
    expect(await screen.findByText(/Stop the affected turn or terminal/)).toBeVisible();
    expect(client.settings).toHaveBeenCalledWith(
      { kind: "session", threadId },
      expect.any(AbortSignal),
    );
    expect(
      screen.getByText(
        "Grant write access to /shared/library. Saved for future runs; this does not enable Strict.",
      ),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Allow for this session" }));
    expect(client.change).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "grant-denial", duration: "session", expectedVersion: 2 }),
    );
    expect(await screen.findByText("Settings changed. Reload before saving.")).toBeVisible();
  });
  it("refreshes active and pending Strict without replacing a local draft or its optimistic version", async () => {
    const client = fixture();
    const user = userEvent.setup();
    render(<SandboxRestrictionsSettings client={client} />);
    await user.type(
      await screen.findByRole("textbox", { name: "Allowed folder path" }),
      "/shared/unsaved",
    );
    await user.click(screen.getByRole("button", { name: /^Add$/ }));
    client.settings.mockImplementation(async (scope) => ({
      ...snapshot(scope),
      version: 3,
      strict: false,
      activeStrict: true,
      pending: true,
      summary: "The admitted Strict policy remains active.",
    }));
    expect(
      await screen.findByText(/Strict active.*changes pending/, {}, { timeout: 5000 }),
    ).toBeVisible();
    expect(screen.getByText("/shared/unsaved")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Save sandbox restrictions" }));
    expect(client.change).toHaveBeenCalledWith(expect.objectContaining({ expectedVersion: 2 }));
  });

  it("retains the folder draft when a stale save is refused", async () => {
    const client = fixture();
    const user = userEvent.setup();
    render(<SandboxRestrictionsSettings client={client} />);
    const input = await screen.findByRole("textbox", { name: "Allowed folder path" });
    await user.type(input, "/shared/new-folder");
    await user.click(screen.getByRole("button", { name: "Add" }));
    await user.click(screen.getByRole("button", { name: "Save sandbox restrictions" }));
    expect(
      await screen.findByText(
        "Settings changed. Reload before saving. Reload discards your draft.",
      ),
    ).toBeVisible();
    expect(screen.getByText("/shared/new-folder")).toBeVisible();
    expect(client.change).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "set-policy",
        policy: expect.objectContaining({
          filesystem: expect.objectContaining({ readOnlyRoots: ["/shared/new-folder"] }),
        }),
      }),
    );
  });
});
