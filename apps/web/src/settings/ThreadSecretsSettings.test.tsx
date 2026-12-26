import type {
  ThreadSecretAction,
  ThreadSecretsClient,
} from "@octant/client-runtime/thread-secrets-client";
import type { ThreadSecretsHostView } from "@octant/contracts/thread-secrets";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { SettingsDisplayMaskContext } from "../privacy/displayMask";
import { ThreadSecretsSettings } from "./ThreadSecretsSettings";

const ACTIVE = "00000000-0000-4000-8000-000000000001";
const REMEMBERED = "00000000-0000-4000-8000-000000000002";
const full: ThreadSecretsHostView = {
  active: [
    {
      id: ACTIVE,
      threadId: "thread",
      threadTitle: "Publish the preview",
      name: "DEPLOY_TOKEN",
      label: "Deploy token",
      kind: "token",
      source: "pasted",
      lifetime: "until-archived",
      delivery: "file-and-environment",
    },
  ],
  remembered: [{ id: REMEMBERED, name: "NPM_TOKEN", source: "pasted" }],
};

function setup(status: "accepted" | "refused" | "throws" = "accepted") {
  let view = full;
  const user = userEvent.setup();
  const sent: ThreadSecretAction[] = [];
  const client: ThreadSecretsClient = {
    read: vi.fn(),
    browse: vi.fn(),
    readHost: async () => view,
    execute: async (command) => {
      sent.push(command);
      if (status === "throws") throw new Error("offline");
      if (status === "refused") return { status, failure: "unavailable" };
      view = { active: [], remembered: [] };
      return { status };
    },
  };
  const settings = (enabled: boolean) => (
    <SettingsDisplayMaskContext value={{ enabled }}>
      <ThreadSecretsSettings client={client} />
    </SettingsDisplayMaskContext>
  );
  const { rerender } = render(settings(false));
  return { sent, user, mask: (enabled: boolean) => rerender(settings(enabled)) };
}

const revokeButton = () =>
  screen.findByRole("button", { name: "Revoke Deploy token, DEPLOY_TOKEN" });

describe("secrets in Settings", () => {
  it.each(["Revoke Deploy token, DEPLOY_TOKEN", "Forget NPM_TOKEN"])(
    "drops the open confirmation and hides names when masking %s",
    async (name) => {
      const { sent, user, mask } = setup();
      await user.click(await screen.findByRole("button", { name }));
      expect(await screen.findByRole("dialog")).toBeVisible();
      mask(true);
      expect(document.body.innerHTML).not.toMatch(
        /Deploy token|DEPLOY_TOKEN|Publish the preview|NPM_TOKEN/,
      );
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(screen.getByText(/Until archived · Entered/)).toBeVisible();
      expect(screen.getByRole("button", { name: "Revoke Secret 1" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "Forget Secret 2" })).toBeDisabled();
      mask(false);
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(screen.getByRole("button", { name })).toBeEnabled();
      expect(sent).toEqual([]);
    },
  );

  it("keeps a late refusal anonymous until the original list is visible again", async () => {
    const request = Promise.withResolvers<Awaited<ReturnType<ThreadSecretsClient["execute"]>>>();
    const client: ThreadSecretsClient = {
      read: vi.fn(),
      browse: vi.fn(),
      readHost: async () => full,
      execute: vi.fn(() => request.promise),
    };
    const view = (enabled: boolean) => (
      <SettingsDisplayMaskContext value={{ enabled }}>
        <ThreadSecretsSettings client={client} />
      </SettingsDisplayMaskContext>
    );
    const user = userEvent.setup();
    const { rerender } = render(view(false));
    await user.click(await revokeButton());
    await user.click(await screen.findByRole("button", { name: "Revoke secret" }));
    rerender(view(true));
    await act(async () => request.reject(new Error("offline")));
    expect(await screen.findByText(/The secret could not be updated/)).toBeVisible();
    expect(document.body.innerHTML).not.toMatch(
      /Deploy token|DEPLOY_TOKEN|Publish the preview|NPM_TOKEN/,
    );
    rerender(view(false));
    expect(screen.getByText(/Deploy token could not be revoked/)).toBeVisible();
    expect(client.execute).toHaveBeenCalledOnce();
  });

  it("names each active secret with its thread and time, and revokes one once I confirm", async () => {
    const { sent, user } = setup();
    expect(
      await screen.findByText("Until archived · Entered · Publish the preview · DEPLOY_TOKEN"),
    ).toBeInTheDocument();
    // One list: a remembered secret stands under the active ones, and says so.
    expect(screen.getAllByRole("heading").map((heading) => heading.textContent)).toEqual([
      "Thread secrets",
    ]);
    expect(
      screen.getByText("Remembered · In this computer's credential store"),
    ).toBeInTheDocument();
    await user.click(await revokeButton());
    const dialog = await screen.findByRole("dialog", { name: "Revoke Deploy token?" });
    expect(dialog).toHaveTextContent("deleted from this computer");
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(sent).toEqual([]);
    await user.click(await revokeButton());
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Revoke secret" }),
    );
    expect(
      await screen.findByText("No thread has a secret, and none is remembered."),
    ).toBeInTheDocument();
    expect(sent).toEqual([{ kind: "revoke", threadId: "thread", secretId: ACTIVE }]);
  });

  it("forgets a remembered secret only after the person confirms", async () => {
    const { sent } = setup();
    await userEvent.click(await screen.findByRole("button", { name: "Forget NPM_TOKEN" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(sent).toEqual([]);
    await userEvent.click(screen.getByRole("button", { name: "Forget NPM_TOKEN" }));
    await userEvent.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Forget secret" }),
    );
    expect(
      await screen.findByText("No thread has a secret, and none is remembered."),
    ).toBeInTheDocument();
    expect(sent).toEqual([{ kind: "forget", id: REMEMBERED }]);
  });

  it.each(["refused", "throws"] as const)(
    "keeps the row and says so when it %s",
    async (status) => {
      const { user } = setup(status);
      await user.click(await revokeButton());
      await user.click(
        within(await screen.findByRole("dialog")).getByRole("button", { name: "Revoke secret" }),
      );
      expect(await screen.findByText(/Deploy token could not be revoked/)).toBeInTheDocument();
      await waitFor(() => expect(screen.getByText("Deploy token")).toBeInTheDocument());
    },
  );
});
