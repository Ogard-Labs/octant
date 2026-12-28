import {
  decodeSandboxPolicy,
  decodeSandboxRestrictionsSnapshot,
  type SandboxRestrictionsScope,
} from "@octant/contracts/sandbox-policy";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import {
  SandboxRestrictionsSettings,
  sandboxScopeLabel,
  strictForNewThreads,
} from "./SandboxRestrictionsSettings";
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

  // An allowed folder, a local service and a blocked action each stood 24px
  // left of the settings around them.
  it("starts every row under Configure protections on one edge, whatever has been added", async () => {
    const sheet = document.createElement("style");
    sheet.textContent = ["src/styles/settings.css", "src/settings/system-settings.css"]
      .map((file) => readFileSync(resolve(process.cwd(), file), "utf8"))
      .join("\n");
    document.head.append(sheet);
    onTestFinished(() => sheet.remove());
    const client = fixture();
    client.settings.mockImplementation(async (scope) => ({
      ...snapshot(scope),
      policy: {
        ...policy,
        filesystem: { ...policy.filesystem, readOnlyRoots: ["/shared/docs"] },
        localServices: [{ host: "127.0.0.1" as const, port: 5173 }],
      },
    }));
    const { container } = render(
      <main className="settings-view">
        <div id="settings-permissions">
          <SandboxRestrictionsSettings client={client} />
        </div>
      </main>,
    );
    expect(await screen.findByText("/shared/docs")).toBeVisible();
    const kinds = new Set<string>();
    for (const row of container.querySelectorAll(".setfold__body > .setgroup > *")) {
      // A fold among the rows takes the edge on its own head, checked with the fold.
      if (row.matches(".setfold")) continue;
      kinds.add(row.classList.item(0) ?? "");
      const line = row.querySelector(":scope > .crow__line") ?? row;
      expect(
        getComputedStyle(line).getPropertyValue("padding-inline-start"),
        row.textContent ?? "",
      ).toBe("var(--oct-settings-row-start)");
    }
    expect([...kinds].sort()).toEqual(["callout", "crow", "sandbox-policy__denial", "setrow"]);
  });

  // Strict is off to begin with, and then nothing confines an agent this way.
  it.each(["Allowed folders", "Blocked actions", "Personal files and credentials"])(
    "says that %s hold with Strict on",
    async (label) => {
      render(<SandboxRestrictionsSettings client={fixture()} />);
      const row = await screen.findByRole("group", { name: `${label} setting` });
      expect(within(row).getByText(/^With Strict on, /)).toBeVisible();
    },
  );

  // The sandbox holds what an agent runs. Octant's own tools still make folders
  // and change settings under Strict, after a card below Full access.
  it("claims no more for Blocked actions than the sandbox holds", async () => {
    render(<SandboxRestrictionsSettings client={fixture()} />);
    const row = await screen.findByRole("group", { name: "Blocked actions setting" });
    expect(
      within(row).getByText(
        "With Strict on, what agents run cannot write outside the allowed folders.",
      ),
    ).toBeVisible();
  });

  it("says what Strict is for new threads and leads to where it is chosen", async () => {
    const user = userEvent.setup();
    const onOpenStrict = vi.fn();
    const client = fixture();
    client.settings.mockImplementation(async (scope) => ({
      ...snapshot(scope),
      strict: scope.kind === "settings" && scope.mode === "code",
    }));
    render(<SandboxRestrictionsSettings client={client} onOpenStrict={onOpenStrict} />);
    const strict = await screen.findByRole("group", { name: "Strict setting" });
    expect(
      await within(strict).findByText(
        "On for new general threads and off for new folder threads, unless a Project or a thread says otherwise.",
      ),
    ).toBeVisible();
    await user.click(within(strict).getByRole("button", { name: "Open Threads to choose Strict" }));
    expect(onOpenStrict).toHaveBeenCalledOnce();
  });

  it("words Strict for new threads without vouching for what it has not read", () => {
    const on = { strict: true };
    const off = { strict: false };
    expect(strictForNewThreads(undefined, off)).toBe("Reading whether Strict is on…");
    expect(strictForNewThreads(on, on)).toMatch(/^On for new threads, unless/);
    expect(strictForNewThreads(off, {})).toMatch(/^Off for new threads, unless/);
    expect(strictForNewThreads(off, on)).toMatch(
      /^On for new folder threads and off for new general threads/,
    );
    // The earlier choice protects Full access alone, so it is not called on.
    const earlier = { strict: true, legacyStrict: true };
    expect(strictForNewThreads(earlier, earlier)).toMatch(
      /^An earlier choice still protects new threads at Full access only/,
    );
    expect(strictForNewThreads(earlier, on)).toMatch(
      /^An earlier choice still protects new general threads at Full access only/,
    );
    expect(strictForNewThreads(off, earlier)).toMatch(
      /^An earlier choice still protects new folder threads at Full access only/,
    );
  });

  it("keeps the protections folded while none is saved, and opens them once one is in use", async () => {
    const quiet = (scope: SandboxRestrictionsScope) => ({
      ...snapshot(scope),
      source: "legacy" as const,
      denials: [],
    });
    const client = fixture();
    client.settings.mockImplementation(async (scope) => quiet(scope));
    const { unmount } = render(<SandboxRestrictionsSettings client={client} />);
    expect(await screen.findByText("Standard")).toBeVisible();
    expect(screen.getByText("Configure protections").closest("details")).not.toHaveAttribute(
      "open",
    );
    unmount();

    const used = fixture();
    const saved = (strict: boolean) => async (scope: SandboxRestrictionsScope) => ({
      ...quiet(scope),
      source:
        scope.kind === "settings" && scope.mode === "work"
          ? ("settings" as const)
          : ("legacy" as const),
      strict,
    });
    used.settings.mockImplementation(saved(true));
    const { unmount: unmountUsed } = render(<SandboxRestrictionsSettings client={used} />);
    expect(await screen.findByText("In use")).toBeVisible();
    expect(screen.getByText("Configure protections").closest("details")).toHaveAttribute("open");
    unmountUsed();

    // The host applies a saved policy only while Strict is on.
    const idle = fixture();
    idle.settings.mockImplementation(saved(false));
    render(<SandboxRestrictionsSettings client={idle} />);
    expect(await screen.findByText("Saved, but not used while Strict is off")).toBeVisible();
    expect(screen.queryByText("In use")).toBeNull();
    expect(screen.getByText("Configure protections").closest("details")).toHaveAttribute("open");
    expect(screen.getByText(/Strict is off here, by default\./)).toBeVisible();
  });

  it("shows the failure and Retry when the protections cannot be read, and calls none of them standard", async () => {
    const client = fixture();
    client.settings.mockRejectedValue(new Error("offline"));
    render(<SandboxRestrictionsSettings client={client} />);
    expect(await screen.findByText("Could not be read")).toBeVisible();
    expect(screen.queryByText("Standard")).toBeNull();
    const fold = screen.getByText("Configure protections").closest("details");
    expect(fold).toHaveAttribute("open");
    expect(screen.getByText("Could not read sandbox restrictions.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Retry" })).toBeVisible();
  });

  it("holds Remove back with the other fields while the computer cannot save a policy", async () => {
    const client = fixture();
    client.settings.mockImplementation(async (scope) => ({
      ...snapshot(scope),
      enrollmentEnabled: false,
      policy: {
        ...policy,
        filesystem: { ...policy.filesystem, readOnlyRoots: ["/shared/library"] },
        localServices: [{ host: "127.0.0.1" as const, port: 5173 }],
      },
    }));
    render(<SandboxRestrictionsSettings client={client} />);
    expect(
      await screen.findByRole("button", { name: "Remove read only folder /shared/library" }),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Remove local service 127.0.0.1:5173" }),
    ).toBeDisabled();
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
    expect(sandboxScopeLabel("General threads")).toBe("General threads");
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
    expect(input).toHaveAccessibleDescription(/Type the full folder path/);
    await user.type(input, "x");
    expect(input).toHaveAttribute("aria-invalid", "false");
    expect(screen.queryByText(/Type the full folder path/)).toBeNull();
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
        "Allows write access to /shared/library. This is saved for later runs and does not turn Strict on.",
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
    expect(screen.getByText("0 extra folders")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Add" }));
    expect(screen.getByText("1 extra folder")).toBeVisible();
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
