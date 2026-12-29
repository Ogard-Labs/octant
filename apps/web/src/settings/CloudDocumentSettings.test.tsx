import type { CloudDocumentSetupClient } from "@octant/client-runtime/cloud-documents";
import type { CloudDocumentConnection } from "@octant/contracts/cloud-documents";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { SettingsDisplayMaskContext } from "../privacy/displayMask";
import { CloudDocumentSettings } from "./CloudDocumentSettings";

const clientId = "123456-example.apps.googleusercontent.com";
const application = "f8b44443-2de3-447a-988e-67819482eb74";
const tenant = "88bd56f6-b27c-4c1e-8d85-3a5b30b886d6";
const microsoft = {
  account: "A user",
  connectionId: "connection-A",
  route: "microsoft",
  service: "onedrive",
  permission: "read-only",
  offline: false,
  picker: false,
  tenant: "9188040d-6c67-4c5b-b112-36a304b66dad",
} as const;
const googleUrl = "https://accounts.google.com/o/oauth2/v2/auth?state=private";
const microsoftUrl =
  "https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize?state=private";
function setup(connections: readonly CloudDocumentConnection[] = []) {
  const user = userEvent.setup();
  const client = {
    list: vi.fn<CloudDocumentSetupClient["list"]>(async () => connections),
    start: vi.fn<CloudDocumentSetupClient["start"]>(async (input) => ({
      attemptId: "test",
      authorizationUrl:
        input.route === "personal"
          ? googleUrl
          : microsoftUrl.replace("consumers", input.tenant ?? ""),
    })),
    status: vi.fn<CloudDocumentSetupClient["status"]>(async () => ({ status: "pending" })),
    cancel: vi.fn<CloudDocumentSetupClient["cancel"]>(async () => {}),
    disconnect: vi.fn<CloudDocumentSetupClient["disconnect"]>(async () => true),
  };
  const openBrowserExternal = vi.fn(async (_url: string) => {});
  const content = (
    <CloudDocumentSettings
      client={client}
      openBrowserExternal={openBrowserExternal}
      pollIntervalMs={10}
    />
  );
  const pane = (enabled: boolean, children = content) => (
    <SettingsDisplayMaskContext value={{ enabled }}>{children}</SettingsDisplayMaskContext>
  );
  const mounted = render(pane(false));
  const mask = (enabled: boolean) => mounted.rerender(pane(enabled));
  const rerender = (next: typeof content) => mounted.rerender(pane(false, next));
  const click = async (name: string) => user.click(await screen.findByRole("button", { name }));
  return { ...mounted, user, client, click, openBrowserExternal, mask, rerender };
}

describe("Cloud document access in Settings", () => {
  it("masks connected accounts and drafts while keeping the original library for consent", async () => {
    const libraryId = "b!selected-drive";
    const { click, client, user, mask } = setup([{ ...microsoft, tenant, libraryId }]);
    await click("Manage OneDrive");
    expect(screen.getByText("OneDrive · Your Microsoft sign-in")).toBeInTheDocument();
    const field = await screen.findByLabelText("Application (client) ID");
    await user.type(field, application);
    mask(true);
    for (const value of [microsoft.account, tenant, libraryId, application]) {
      expect(document.body.innerHTML).not.toContain(value);
    }
    expect(field).toHaveAttribute("readonly");
    expect(screen.getByLabelText("Directory (tenant) ID")).toHaveAttribute("readonly");
    expect(screen.getByLabelText(/SharePoint library/)).toHaveAttribute("readonly");
    expect(client.start).not.toHaveBeenCalled();
    mask(false);
    expect(field).toHaveValue(application);
    mask(true);
    await click("Continue to Microsoft");
    expect(client.start).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        clientId: application,
        tenant,
        libraryId,
        replaces: microsoft.connectionId,
      }),
    );
  });

  it("offers the Picker first, discloses custody and requests only selected files after explicit consent", async () => {
    const { user, click, client, openBrowserExternal } = setup();
    await screen.findByRole("button", { name: "Choose files…" });
    expect(screen.queryByText(/experiment|Octant Google/i)).toBeNull();
    expect(screen.getByText(/Composio stores.*retention/)).toBeVisible();
    expect(client.start).not.toHaveBeenCalled();
    await click("Choose files…");
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("drive.file");
    expect(dialog).not.toHaveTextContent("drive.readonly");
    expect(dialog).toHaveTextContent(/Personal mode.*creator.*Internal or External/);
    expect(dialog).toHaveTextContent(/standard Desktop client separate from your MCP client/);
    expect(dialog).toHaveTextContent(/Google Picker and Drive APIs.*Docs, Sheets or Slides/);
    expect(dialog).not.toHaveTextContent(/AI-powered agent/);
    expect(within(dialog).queryByLabelText(/secret/i)).toBeNull();
    await user.type(within(dialog).getByLabelText("Desktop client ID"), clientId);
    expect(client.start).not.toHaveBeenCalled();
    await click("Open Google Picker");
    await waitFor(() => expect(openBrowserExternal).toHaveBeenCalledWith(googleUrl));
    expect(client.start).toHaveBeenCalledWith({
      clientId,
      route: "personal",
      service: "drive",
      picker: true,
      permission: "read-write",
      offline: false,
    });
    expect(document.body).not.toHaveTextContent("state=private");
    await click("Cancel sign-in");
    expect(client.cancel).toHaveBeenCalledWith("test");
    expect(client.disconnect).not.toHaveBeenCalled();
    expect(client.start).toHaveBeenCalledTimes(1);
  });

  it("explains the Windows credential size limit only when remembering a Picker selection", async () => {
    const { click, user, client } = setup();
    await click("Choose files…");
    const dialog = await screen.findByRole("dialog");
    const persist = within(dialog).getByRole("checkbox", { name: /offline access/ });
    expect(dialog).not.toHaveTextContent(/Windows/);
    await user.click(persist);
    expect(dialog).toHaveTextContent(/Windows.*credential size limit.*fewer files/i);
    await user.click(persist);
    expect(dialog).not.toHaveTextContent(/Windows/);
    expect(client.start).not.toHaveBeenCalled();
  });

  it("keeps Mail independent of Files and asks separately for offline access", async () => {
    const { user, client, click, openBrowserExternal } = setup([microsoft]);
    client.status.mockResolvedValueOnce({ status: "refused" });
    await click("Connect Outlook…");
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent(/Outlook.com.*Exchange Online/);
    expect(dialog).toHaveTextContent(/separate public desktop apps for Files and Mail/);
    expect(dialog).toHaveTextContent("http://localhost/octant/documents/microsoft");
    expect(dialog).toHaveTextContent("Mail.Read");
    expect(dialog).toHaveTextContent("openid");
    expect(dialog).not.toHaveTextContent("Files.Read");
    expect(within(dialog).queryByRole("checkbox", { name: /write/i })).toBeNull();
    await user.type(within(dialog).getByLabelText("Application (client) ID"), application);
    const persist = within(dialog).getByRole("checkbox", { name: /offline_access/ });
    expect(persist).not.toBeChecked();
    await user.click(persist);
    expect(dialog).not.toHaveTextContent(/Windows/);
    await click("Continue to Microsoft");
    await waitFor(() => expect(openBrowserExternal).toHaveBeenCalledWith(microsoftUrl));
    expect(client.start).toHaveBeenCalledWith({
      clientId: application,
      route: "microsoft",
      service: "outlook",
      permission: "read-only",
      tenant: "consumers",
      picker: false,
      offline: true,
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(/access was refused/i);
    expect(screen.getByText(/A user/)).toBeVisible();
    expect(client.disconnect).not.toHaveBeenCalled();
    expect(client.start).toHaveBeenCalledTimes(1);
  });

  it("reports a sign-in cancelled in the browser as a fact, not a failure", async () => {
    const { user, client, click } = setup();
    client.status.mockResolvedValueOnce({ status: "cancelled" });
    await click("Choose files…");
    await user.type(screen.getByLabelText("Desktop client ID"), clientId);
    await click("Open Google Picker");
    const notice = await screen.findByText("Sign-in was cancelled.");
    expect(notice.closest('[role="status"]')).toBeVisible();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(client.start).toHaveBeenCalledTimes(1);
  });

  it("starts Files with read access and requires a tenant and an explicit choice for work account writes", async () => {
    const { user, client, click } = setup();
    await click("Connect OneDrive…");
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("Files.Read");
    expect(dialog).toHaveTextContent(/separate public desktop apps for Files and Mail/);
    expect(dialog).toHaveTextContent(/combine permissions or invalidate access/);
    expect(dialog).not.toHaveTextContent(/Files.ReadWrite|Mail.Read/);
    await user.type(within(dialog).getByLabelText("Application (client) ID"), application);
    await click("Work or school");
    expect(screen.getByRole("button", { name: "Continue to Microsoft" })).toBeDisabled();
    await user.type(within(dialog).getByLabelText("Directory (tenant) ID"), tenant);
    const library = within(dialog).getByLabelText(/SharePoint library/);
    await user.type(library, "https://example.invalid/");
    expect(screen.getByRole("button", { name: "Continue to Microsoft" })).toBeDisabled();
    await user.clear(library);
    await user.type(library, "b!selected-drive");
    await user.click(within(dialog).getByRole("checkbox", { name: /write/i }));
    expect(dialog).toHaveTextContent("Files.ReadWrite");
    await click("Continue to Microsoft");
    expect(client.start).toHaveBeenCalledWith({
      clientId: application,
      route: "microsoft",
      service: "onedrive",
      tenant,
      libraryId: "b!selected-drive",
      permission: "read-write",
      picker: false,
      offline: false,
    });
  });

  it("requests broader Google read access separately and never upgrades after refusal", async () => {
    const { user, click, client } = setup();
    client.start.mockResolvedValueOnce(undefined);
    await click("Connect Drive…");
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("drive.readonly");
    expect(dialog).not.toHaveTextContent("drive.file");
    await user.type(within(dialog).getByLabelText("Desktop client ID"), clientId);
    expect(dialog).toHaveTextContent(/standard Desktop client separate from your MCP client/);
    expect(dialog).not.toHaveTextContent(/AI-powered agent/);
    await click("Continue to Google");
    expect(client.start).toHaveBeenCalledWith({
      clientId,
      route: "personal",
      service: "drive",
      picker: false,
      permission: "read-only",
      offline: false,
    });
    expect(await screen.findByText(/couldn't start/i)).toBeVisible();
    expect(client.start).toHaveBeenCalledTimes(1);
  });

  it("does not follow unrelated or cross-provider links from a failed start", async () => {
    const { user, click, client, openBrowserExternal } = setup();
    client.start.mockResolvedValueOnce({ attemptId: "invalid", authorizationUrl: microsoftUrl });
    await click("Choose files…");
    await user.type(screen.getByLabelText("Desktop client ID"), clientId);
    await click("Open Google Picker");
    await waitFor(() => expect(client.cancel).toHaveBeenCalledWith("invalid"));
    expect(openBrowserExternal).not.toHaveBeenCalled();
    expect(client.status).not.toHaveBeenCalled();
  });

  it("reopens the current account without a prompt and narrows only the chosen service", async () => {
    const { user, click, client } = setup([{ ...microsoft, permission: "read-write" }]);
    client.status.mockResolvedValueOnce({ status: "connected" });
    client.list.mockResolvedValue([microsoft]);
    expect(await screen.findByText(/A user/)).toBeVisible();
    expect(screen.getByText(/Files.ReadWrite/)).toBeVisible();
    expect(client.start).not.toHaveBeenCalled();
    await click("Manage OneDrive");
    expect(await screen.findByText(/switch account/i)).toBeVisible();
    expect(screen.queryByLabelText("Directory (tenant) ID")).toBeNull();
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Application (client) ID"), application);
    await user.click(within(dialog).getByRole("checkbox", { name: /write/i }));
    expect(dialog).toHaveTextContent(/narrow access.*different client/i);
    await click("Continue to Microsoft");
    expect(client.start).toHaveBeenCalledWith({
      clientId: application,
      route: "microsoft",
      service: "onedrive",
      tenant: "consumers",
      permission: "read-only",
      picker: false,
      offline: false,
      replaces: microsoft.connectionId,
    });
    await waitFor(() => expect(client.list).toHaveBeenCalledTimes(2));
    expect(client.disconnect).not.toHaveBeenCalled();
  });

  it("switches the selected Files account and keeps Mail on the original account", async () => {
    const mail = { ...microsoft, service: "outlook", connectionId: "mail-A" } as const;
    const { client, click, user } = setup([microsoft, mail]);
    await click("Manage OneDrive");
    await click("Work or school");
    await user.type(screen.getByLabelText("Application (client) ID"), application);
    await user.type(screen.getByLabelText("Directory (tenant) ID"), tenant);
    client.list.mockResolvedValue([
      { ...microsoft, tenant, account: "B user", connectionId: "connection-B" },
      mail,
    ]);
    client.status.mockResolvedValueOnce({ status: "connected" });
    await click("Continue to Microsoft");
    expect(client.start).toHaveBeenCalledExactlyOnceWith({
      route: "microsoft",
      service: "onedrive",
      tenant,
      clientId: application,
      permission: "read-only",
      offline: false,
      picker: false,
      replaces: "connection-A",
    });
    expect(await screen.findByText("B user")).toBeVisible();
    expect(screen.getByText("A user")).toBeVisible();
    expect(screen.getByRole("button", { name: "Manage Outlook Mail" })).toHaveAccessibleDescription(
      /A user.*Mail.Read/,
    );
    expect(client.disconnect).not.toHaveBeenCalled();
  });

  it("cancels an attempt returned after leaving the thread without opening a browser", async () => {
    const { user, click, client, openBrowserExternal, unmount } = setup();
    const started = Promise.withResolvers<{ attemptId: string; authorizationUrl: string }>();
    client.start.mockReturnValueOnce(started.promise);
    await click("Choose files…");
    await user.type(screen.getByLabelText("Desktop client ID"), clientId);
    await click("Open Google Picker");
    unmount();
    started.resolve({ attemptId: "late", authorizationUrl: googleUrl });
    await waitFor(() => expect(client.cancel).toHaveBeenCalledWith("late"));
    expect(openBrowserExternal).not.toHaveBeenCalled();
  });

  it("explains provider revocation and disconnects only the chosen local grant", async () => {
    const { client, click, mask } = setup([
      microsoft,
      { ...microsoft, service: "outlook", connectionId: "other", account: "B user" },
    ]);
    await click("Disconnect OneDrive…");
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent(/revoke.*Microsoft/);
    expect(dialog).toHaveTextContent("A user");
    mask(true);
    expect(document.body.innerHTML).not.toMatch(/A user|B user/);
    expect(client.disconnect).not.toHaveBeenCalled();
    await click("Disconnect OneDrive");
    expect(client.disconnect).toHaveBeenCalledExactlyOnceWith("connection-A");
  });

  it("hides setup and drops the last account when another thread denies access", async () => {
    const { client, rerender, openBrowserExternal } = setup([microsoft]);
    expect(await screen.findByText(/A user/)).toBeVisible();
    rerender(
      <CloudDocumentSettings
        client={{ ...client, list: async () => undefined }}
        openBrowserExternal={openBrowserExternal}
      />,
    );
    expect(await screen.findByText(/Couldn't confirm document access/)).toBeVisible();
    expect(screen.queryByText(/A user/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Choose files…" })).toBeNull();
    expect(client.start).not.toHaveBeenCalled();
  });

  it("does not reopen the browser when the application refreshes during consent", async () => {
    const { client, click, user, rerender, openBrowserExternal } = setup();
    const checking = Promise.withResolvers<{ status: "connected" }>();
    client.status.mockReturnValueOnce(checking.promise);
    await click("Choose files…");
    await user.type(screen.getByLabelText("Desktop client ID"), clientId);
    await click("Open Google Picker");
    await waitFor(() => expect(client.status).toHaveBeenCalledTimes(1));
    rerender(<CloudDocumentSettings client={client} openBrowserExternal={async () => {}} />);
    await click("Cancel sign-in");
    checking.resolve({ status: "connected" });
    expect(client.start).toHaveBeenCalledTimes(1);
    expect(client.cancel).toHaveBeenCalledTimes(1);
    expect(openBrowserExternal).toHaveBeenCalledTimes(1);
    expect(client.disconnect).not.toHaveBeenCalled();
  });

  it("requires a new write choice when changing from Picker to broader Drive access", async () => {
    const picked = {
      ...microsoft,
      route: "personal",
      service: "drive",
      permission: "read-write",
      picker: true,
    } as const;
    const { client, click, user } = setup([picked]);
    await click("Manage Google Drive");
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("drive.file");
    await click("All Drive files");
    expect(dialog).toHaveTextContent(/narrow access.*different client/i);
    expect(dialog).toHaveTextContent("drive.readonly");
    expect(dialog).not.toHaveTextContent("drive.file");
    await user.click(within(dialog).getByRole("checkbox", { name: /writes/ }));
    expect(dialog).toHaveTextContent("drive.readonly and drive.file");
    await click("Cancel");
    expect(client.start).not.toHaveBeenCalled();
    expect(client.disconnect).not.toHaveBeenCalled();
  });
});
