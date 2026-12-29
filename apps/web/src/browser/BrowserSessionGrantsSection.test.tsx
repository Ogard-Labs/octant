import { expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { decodeBrowserSessionGrantsResult } from "@octant/contracts/browser-session-grants";
import { octantSettingsRegistry } from "../settings/octantSettingsRegistry";
import { BrowserSessionGrantsSection } from "./BrowserSessionGrantsSection";

// The review names the setting that decides this, by the name Settings gives it.
const withoutWindows = octantSettingsRegistry.sections
  .flatMap((section) => section.settings)
  .find((setting) => String(setting.id) === "persistent-browser-owner")?.label;

const seedGrant = {
  grantId: "10000000-0000-4000-8000-000000000001",
  target: {
    grantee: { kind: "child", runId: "20000000-0000-4000-8000-000000000001" },
    label: "Read the daily report",
    modelId: "example-model",
    authority: {
      hostId: "30000000-0000-4000-8000-000000000001",
      mode: "work",
      projectId: "40000000-0000-4000-8000-000000000001",
      providerInstanceId: "50000000-0000-4000-8000-000000000001",
      extension: { kind: "core" },
    },
  },
  profile: { kind: "personal" },
  profileLabel: "Personal",
  origins: ["https://example.com"],
  grantedAt: "2026-11-07T10:00:00.000Z",
  expiresAt: "2026-11-07T10:15:00.000Z",
};

it.each(["child", "routine"] as const)(
  "reviews the exact %s, account, sites and expiry before granting and keeps revocation visible",
  async (kind) => {
    const grant = {
      ...seedGrant,
      continuesWithoutWindow: kind === "routine",
      survivesRestart: true,
      target: {
        ...seedGrant.target,
        grantee:
          kind === "child"
            ? seedGrant.target.grantee
            : { kind, routineId: "20000000-0000-4000-8000-000000000002" },
      },
    };

    const user = userEvent.setup();
    let active = false;
    const manageSessionGrants = vi.fn(async (command) =>
      decodeBrowserSessionGrantsResult(
        command.kind === "targets"
          ? { kind: "browser-session-targets", targets: [grant.target] }
          : command.kind === "list"
            ? { kind: "browser-session-grants", grants: active ? [grant] : [] }
            : command.kind === "review"
              ? {
                  kind: "browser-session-review",
                  reviewId: "60000000-0000-4000-8000-000000000001",
                  grant,
                }
              : command.kind === "grant"
                ? ((active = true), { kind: "browser-session-granted", grant })
                : ((active = false), { kind: "browser-session-revoked", grantId: grant.grantId }),
      ),
    );
    render(
      <BrowserSessionGrantsSection
        client={{ manageSessionGrants }}
        profiles={[{ profile: { kind: "personal" }, label: "Personal", sizeBytes: 0 }]}
      />,
    );
    await user.click(await screen.findByRole("button", { name: "New session permission…" }));
    await user.click(screen.getByRole("combobox", { name: "Caller" }));
    await user.click(
      await screen.findByRole("option", {
        name: `${kind === "child" ? "Agent" : "Automation"} · Read the daily report`,
      }),
    );
    await user.click(screen.getByRole("combobox", { name: "Profile" }));
    await user.click(await screen.findByRole("option", { name: "Personal" }));
    await user.type(screen.getByRole("textbox", { name: "HTTPS origins" }), "https://example.com");
    await user.click(screen.getByRole("button", { name: "Review permission" }));
    expect(await screen.findByText("example-model")).toBeVisible();
    expect(
      manageSessionGrants.mock.calls.find(([command]) => command.kind === "review")?.[0],
    ).toMatchObject({ durationMinutes: kind === "routine" ? 10080 : 15 });
    expect(screen.getByText("https://example.com")).toBeVisible();
    expect(
      screen.getByText(
        kind === "routine"
          ? `This permission keeps working after the last window closes. Turning off ${withoutWindows} ends it.`
          : `This permission needs a window on this computer with this Project open. Turning on ${withoutWindows} later does not change that.`,
      ),
    ).toBeVisible();
    expect(
      screen.getByText(/This permission survives an Octant restart and an app update/),
    ).toBeVisible();
    expect(manageSessionGrants.mock.calls.some(([command]) => command.kind === "grant")).toBe(
      false,
    );
    await user.click(screen.getByRole("button", { name: "Grant session permission" }));
    const granted = await screen.findByText(/Kept across restarts/);
    expect(granted).toBeVisible();
    expect(granted).toHaveTextContent(
      kind === "routine"
        ? "Continues when windows close"
        : "Needs a window on this computer with this Project open",
    );
    const revoke = await screen.findByRole("button", {
      name: "Revoke permission for Read the daily report",
    });
    await user.click(revoke);
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Revoke permission for Read the daily report" }),
      ).toBeNull(),
    );
  },
);

it("says that a terminal's permission ends with its terminal and with the window that let it", async () => {
  const user = userEvent.setup();
  const grant = {
    ...seedGrant,
    target: {
      ...seedGrant.target,
      label: "zsh in octant",
      grantee: { kind: "terminal", grantId: "20000000-0000-4000-8000-000000000003" },
    },
  };
  const manageSessionGrants = vi.fn(async (command) =>
    decodeBrowserSessionGrantsResult(
      command.kind === "targets"
        ? { kind: "browser-session-targets", targets: [grant.target] }
        : command.kind === "list"
          ? { kind: "browser-session-grants", grants: [grant] }
          : {
              kind: "browser-session-review",
              reviewId: "60000000-0000-4000-8000-000000000001",
              grant,
            },
    ),
  );
  render(
    <BrowserSessionGrantsSection
      client={{ manageSessionGrants }}
      profiles={[{ profile: { kind: "personal" }, label: "Personal", sizeBytes: 0 }]}
    />,
  );
  // Any other window with the Project open does not keep it, so the row names none.
  const row = await screen.findByText(/Ends when Octant restarts/);
  expect(row).toHaveTextContent(
    "Ends when the terminal closes, or the window where you let it use the Browser",
  );
  expect(row).not.toHaveTextContent("with this Project open");
  await user.click(await screen.findByRole("button", { name: "New session permission…" }));
  await user.click(screen.getByRole("combobox", { name: "Caller" }));
  await user.click(await screen.findByRole("option", { name: "Terminal · zsh in octant" }));
  await user.click(screen.getByRole("combobox", { name: "Profile" }));
  await user.click(await screen.findByRole("option", { name: "Personal" }));
  await user.type(screen.getByRole("textbox", { name: "HTTPS origins" }), "https://example.com");
  await user.click(screen.getByRole("button", { name: "Review permission" }));
  expect(
    await screen.findByText(
      "This permission ends when the terminal closes, or the window where you let it use the Browser.",
    ),
  ).toBeVisible();
});
