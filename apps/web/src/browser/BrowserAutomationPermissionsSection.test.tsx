import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { decodeBrowserDownloadPermissionsResult } from "@octant/contracts/browser-download-permissions";
import { decodeBrowserSessionGrantsResult } from "@octant/contracts/browser-session-grants";
import { decodeBrowserUploadPermissionsResult } from "@octant/contracts/browser-upload-permissions";
import { BrowserAutomationPermissionsSection } from "./BrowserAutomationPermissionsSection";

const target = {
  grantee: { kind: "routine", routineId: "20000000-0000-4000-8000-000000000001" },
  label: "Send report",
  modelId: "example-model",
  authority: {
    hostId: "30000000-0000-4000-8000-000000000001",
    mode: "work",
    projectId: "40000000-0000-4000-8000-000000000001",
    providerInstanceId: "50000000-0000-4000-8000-000000000001",
    extension: { kind: "core" },
  },
};
const folder = { id: `folder_${"b".repeat(64)}`, label: "Reports", kind: "extra" };
const personal = [{ profile: { kind: "personal" as const }, label: "Personal", sizeBytes: 0 }];

/** Three empty lists; `callers` says whether any automation can take a permission. */
function clients(callers: boolean) {
  const manageSessionGrants = vi.fn(async (command: { readonly kind: string }) =>
    decodeBrowserSessionGrantsResult(
      command.kind === "targets"
        ? { kind: "browser-session-targets", targets: callers ? [target] : [] }
        : { kind: "browser-session-grants", grants: [] },
    ),
  );
  const manageDownloadPermissions = vi.fn(async (command: { readonly kind: string }) =>
    decodeBrowserDownloadPermissionsResult(
      command.kind === "targets"
        ? {
            kind: "download-permission-targets",
            targets: callers ? [{ target, folders: [folder] }] : [],
          }
        : { kind: "download-permissions", permissions: [] },
    ),
  );
  const manageUploadPermissions = vi.fn(async (command: { readonly kind: string }) =>
    decodeBrowserUploadPermissionsResult(
      command.kind === "targets"
        ? {
            kind: "upload-permission-targets",
            targets: callers ? [{ target, folders: [folder] }] : [],
          }
        : { kind: "upload-permissions", permissions: [] },
    ),
  );
  return { manageSessionGrants, manageDownloadPermissions, manageUploadPermissions };
}

it("draws session, download and upload permissions as one section with one empty line", async () => {
  render(<BrowserAutomationPermissionsSection client={clients(true)} profiles={personal} />);
  expect(await screen.findByText("No automation permissions.")).toBeVisible();
  expect(screen.getAllByRole("heading", { name: "Automation permissions" })).toHaveLength(1);
  expect(screen.queryByText("No session permissions.")).toBeNull();
  expect(screen.queryByText("No recurring downloads.")).toBeNull();
  expect(screen.queryByText("No recurring uploads.")).toBeNull();
  expect(screen.getAllByRole("button", { name: /Refresh/ })).toHaveLength(1);
});

it("opens the chosen kind's review from the one New permission menu", async () => {
  const user = userEvent.setup();
  render(<BrowserAutomationPermissionsSection client={clients(true)} profiles={personal} />);
  await screen.findByText("No automation permissions.");
  await user.click(screen.getByRole("button", { name: "New permission…" }));
  expect(await screen.findByRole("menuitem", { name: "Session permission…" })).toBeVisible();
  expect(screen.getByRole("menuitem", { name: "Upload permission…" })).toBeVisible();
  await user.click(screen.getByRole("menuitem", { name: "Download permission…" }));
  expect(await screen.findByText("Review recurring downloads")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByText("Review recurring downloads")).toBeNull());
});

it("reloads every kind with its one Refresh", async () => {
  const user = userEvent.setup();
  const client = clients(true);
  render(<BrowserAutomationPermissionsSection client={client} profiles={personal} />);
  await screen.findByText("No automation permissions.");
  const before = [
    client.manageSessionGrants.mock.calls.length,
    client.manageDownloadPermissions.mock.calls.length,
    client.manageUploadPermissions.mock.calls.length,
  ];
  await user.click(screen.getByRole("button", { name: "Refresh automation permissions" }));
  await waitFor(() => {
    expect(client.manageSessionGrants.mock.calls.length).toBeGreaterThan(before[0] ?? 0);
    expect(client.manageDownloadPermissions.mock.calls.length).toBeGreaterThan(before[1] ?? 0);
    expect(client.manageUploadPermissions.mock.calls.length).toBeGreaterThan(before[2] ?? 0);
  });
});

it("holds New permission and says why in the row's sentence while nothing can take one", async () => {
  render(<BrowserAutomationPermissionsSection client={clients(false)} profiles={personal} />);
  expect(await screen.findByText(/Nothing in this Project can take one yet\.$/)).toBeVisible();
  expect(screen.getByRole("button", { name: "New permission…" })).toBeDisabled();
  expect(screen.getByText("No automation permissions.")).toBeVisible();
});

it("holds back only the kind whose list could not be read", async () => {
  const user = userEvent.setup();
  const client = clients(true);
  client.manageDownloadPermissions.mockRejectedValue(new Error("offline"));
  render(<BrowserAutomationPermissionsSection client={client} profiles={personal} />);
  const trigger = screen.getByRole("button", { name: "New permission…" });
  await waitFor(() => expect(trigger).toBeEnabled());
  await user.click(trigger);
  expect(await screen.findByRole("menuitem", { name: "Session permission…" })).not.toHaveAttribute(
    "aria-disabled",
    "true",
  );
  expect(screen.getByRole("menuitem", { name: "Download permission…" })).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  expect(screen.getByText("Could not be read. Refresh to try again.")).toBeVisible();
});
