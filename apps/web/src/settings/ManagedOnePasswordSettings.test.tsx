import { decodeUtcTimestamp } from "@octant/contracts";
import type { ManagedOnePasswordClient } from "@octant/client-runtime/secret-stores-client";
import type {
  ManagedOnePasswordCommand,
  ManagedOnePasswordResult,
  ManagedOnePasswordStatusView,
} from "@octant/contracts/secret-stores";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { SettingsDisplayMaskContext } from "../privacy/displayMask";
import { ManagedOnePasswordSettings } from "./ManagedOnePasswordSettings";

const ACCOUNT_ID = "11111111-1111-4111-8111-111111111111";
const BINDING_ID = "22222222-2222-4222-8222-222222222222";
const NOW = decodeUtcTimestamp("2027-01-02T10:00:00.000Z");

function unconfiguredStatus(): ManagedOnePasswordStatusView {
  return {
    available: true,
    configured: false,
    bindings: [],
    availableOperations: [
      {
        id: "linear-account-check",
        label: "Linear API token",
        reason: "Check that this token can access your Linear account.",
        consumer: "Linear",
        readOnly: true,
      },
    ],
  };
}

function configuredStatus(): ManagedOnePasswordStatusView {
  return {
    available: true,
    configured: true,
    account: {
      accountId: ACCOUNT_ID,
      displayName: "Dedicated Octant vault",
      vaultId: "v".repeat(26),
      vaultTitle: "Octant Read-Only",
      signInHost: "my.1password.com",
      activeItemCount: 1,
      configuredAt: NOW,
      revision: "rev-1",
      ownerConfirmedReadOnlyScope: true,
    },
    bindings: [
      {
        bindingId: BINDING_ID,
        accountId: ACCOUNT_ID,
        displayName: "Work Linear",
        allowedOperationIds: ["linear-account-check"],
        revision: "brev-1",
        updatedAt: NOW,
      },
    ],
    availableOperations: [
      {
        id: "linear-account-check",
        label: "Linear API token",
        reason: "Check that this token can access your Linear account.",
        consumer: "Linear",
        readOnly: true,
      },
    ],
  };
}

function makeClient(
  readStatus: () => ManagedOnePasswordStatusView,
  onCommand: (command: ManagedOnePasswordCommand) => ManagedOnePasswordResult,
) {
  const commands: ManagedOnePasswordCommand[] = [];
  const client: ManagedOnePasswordClient = {
    status: vi.fn(async () => ({
      kind: "managed-onepassword-status" as const,
      status: readStatus(),
    })),
    execute: vi.fn(async (command) => {
      commands.push(command);
      return onCommand(command);
    }),
  };
  return { client, commands };
}

describe("ManagedOnePasswordSettings", () => {
  it("requires read-only scope attestation, clears the token immediately on submit, and connects", async () => {
    let connected = false;
    const { client, commands } = makeClient(
      () => (connected ? configuredStatus() : unconfiguredStatus()),
      (command) => {
        if (command.kind === "configure") {
          connected = true;
          const account = configuredStatus().account;
          if (account === undefined) throw new Error("Expected account fixture");
          return { kind: "managed-onepassword-configured", account };
        }
        return { kind: "managed-onepassword-refused", reason: "unavailable", message: "No" };
      },
    );
    const user = userEvent.setup();
    render(<ManagedOnePasswordSettings client={client} />);

    const nameInput = await screen.findByLabelText("1Password connection name");
    const tokenInput = screen.getByLabelText("1Password service account token");
    const connectButton = screen.getByRole("button", { name: "Connect dedicated vault" });

    await user.type(nameInput, "Dedicated Octant vault");
    await user.type(tokenInput, "ops_sensitive_service_account_token_value");
    expect(connectButton).toBeDisabled();

    await user.click(
      screen.getByLabelText(
        "I verified in 1Password that this service account has read-only access to one dedicated custom vault and no Environments.",
      ),
    );
    expect(connectButton).toBeEnabled();

    await user.click(connectButton);
    await waitFor(() => expect(commands).toHaveLength(1));
    expect(commands[0]).toEqual({
      kind: "configure",
      displayName: "Dedicated Octant vault",
      token: "ops_sensitive_service_account_token_value",
      ownerConfirmedReadOnlyScope: true,
    });
    expect(document.body.innerHTML).not.toContain("ops_sensitive_service_account_token_value");
    expect(await screen.findByText(/Octant Read-Only/)).toBeInTheDocument();
  });

  it("loads dedicated vault items, saves a binding, removes a binding, and confirms removing the connection", async () => {
    let current = configuredStatus();
    const itemId = "i".repeat(26);
    const { client, commands } = makeClient(
      () => current,
      (command) => {
        if (command.kind === "list-items") {
          return {
            kind: "managed-onepassword-items",
            truncated: false,
            items: [{ id: itemId, title: "Linear Service Token" }],
          };
        }
        if (command.kind === "save-binding") {
          const saved = {
            bindingId: "33333333-3333-4333-8333-333333333333",
            accountId: ACCOUNT_ID,
            displayName: command.displayName,
            allowedOperationIds: command.allowedOperationIds,
            revision: "brev-2",
            updatedAt: NOW,
          };
          current = { ...current, bindings: [...current.bindings, saved] };
          return { kind: "managed-onepassword-binding-saved", binding: saved, replaced: false };
        }
        if (command.kind === "remove-binding") {
          current = {
            ...current,
            bindings: current.bindings.filter((item) => item.bindingId !== command.bindingId),
          };
          return { kind: "managed-onepassword-binding-removed" };
        }
        if (command.kind === "remove") {
          current = unconfiguredStatus();
          return { kind: "managed-onepassword-removed", accountId: ACCOUNT_ID };
        }
        return { kind: "managed-onepassword-refused", reason: "unavailable", message: "No" };
      },
    );
    const user = userEvent.setup();
    render(<ManagedOnePasswordSettings client={client} />);

    await user.click(await screen.findByRole("button", { name: "Load vault items" }));
    const accountInput = await screen.findByLabelText("Binding account name");
    expect(accountInput).toHaveValue("Linear Service Token");

    await user.click(screen.getByLabelText("Linear API token (Linear)"));
    await user.click(screen.getByRole("button", { name: "Save binding" }));
    await waitFor(() =>
      expect(commands).toContainEqual({
        kind: "save-binding",
        displayName: "Linear Service Token",
        itemId,
        fieldId: "credential",
        allowedOperationIds: ["linear-account-check"],
      }),
    );

    const removeButtons = await screen.findAllByRole("button", { name: "Remove" });
    await user.click(removeButtons[0] as HTMLElement);
    await waitFor(() =>
      expect(commands).toContainEqual({ kind: "remove-binding", bindingId: BINDING_ID }),
    );

    await user.click(screen.getByRole("button", { name: "Remove connection" }));
    const dialog = await screen.findByRole("dialog", { name: "Remove 1Password connection?" });
    expect(dialog).toBeInTheDocument();
    await user.click(screen.getAllByRole("button", { name: "Remove connection" }).at(-1)!);
    await waitFor(() => expect(commands).toContainEqual({ kind: "remove" }));
  });

  it("masks typed tokens, vault titles, and saved account names when Broadcast display masking is on", async () => {
    const { client } = makeClient(unconfiguredStatus, () => ({
      kind: "managed-onepassword-refused",
      reason: "unavailable",
      message: "SensitiveVaultTitle error",
    }));
    const view = (enabled: boolean) => (
      <SettingsDisplayMaskContext value={{ enabled }}>
        <ManagedOnePasswordSettings client={client} />
      </SettingsDisplayMaskContext>
    );
    const mounted = render(view(false));
    const nameInput = await screen.findByLabelText("1Password connection name");
    const tokenInput = screen.getByLabelText("1Password service account token");
    fireEvent.change(nameInput, { target: { value: "PrivateVaultLabel" } });
    fireEvent.change(tokenInput, { target: { value: "ops_live_secret_draft" } });

    mounted.rerender(view(true));
    expect(document.body.innerHTML).not.toContain("PrivateVaultLabel");
    expect(document.body.innerHTML).not.toContain("ops_live_secret_draft");
    expect(nameInput).toHaveAttribute("readonly");
    expect(tokenInput).toHaveAttribute("readonly");
  });

  it("preserves vault item selection by ID across reordered reloads and invalidates the draft when the selected item disappears", async () => {
    const firstId = "a".repeat(26);
    const secondId = "b".repeat(26);
    let itemLists: ReadonlyArray<ReadonlyArray<{ readonly id: string; readonly title: string }>> = [
      [
        { id: firstId, title: "First" },
        { id: secondId, title: "Second" },
      ],
      [
        { id: secondId, title: "Second" },
        { id: firstId, title: "First" },
      ],
      [{ id: secondId, title: "Second" }],
    ];
    let loadCount = 0;
    const { client, commands } = makeClient(
      () => configuredStatus(),
      (command) => {
        if (command.kind === "list-items") {
          const items = itemLists[Math.min(loadCount, itemLists.length - 1)] ?? [];
          loadCount += 1;
          return { kind: "managed-onepassword-items", truncated: false, items };
        }
        if (command.kind === "save-binding") {
          return {
            kind: "managed-onepassword-binding-saved",
            binding: {
              bindingId: "33333333-3333-4333-8333-333333333333",
              accountId: ACCOUNT_ID,
              displayName: command.displayName,
              allowedOperationIds: command.allowedOperationIds,
              revision: "brev-2",
              updatedAt: NOW,
            },
            replaced: false,
          };
        }
        return { kind: "managed-onepassword-refused", reason: "unavailable", message: "No" };
      },
    );
    const user = userEvent.setup();
    render(<ManagedOnePasswordSettings client={client} />);

    // First load selects First and prefills label "First".
    await user.click(await screen.findByRole("button", { name: "Load vault items" }));
    expect(await screen.findByLabelText("Binding account name")).toHaveValue("First");
    await user.click(screen.getByLabelText("Linear API token (Linear)"));

    // Second load reorders [Second, First]: selection must stay on First, not jump to Second.
    await user.click(screen.getByRole("button", { name: "Load vault items" }));
    await waitFor(() => expect(loadCount).toBe(2));
    await user.click(screen.getByRole("button", { name: "Save binding" }));
    await waitFor(() =>
      expect(commands).toContainEqual({
        kind: "save-binding",
        displayName: "First",
        itemId: firstId,
        fieldId: "credential",
        allowedOperationIds: ["linear-account-check"],
      }),
    );

    // Third load removes First: draft must invalidate and Save binding must be disabled.
    await user.click(screen.getByRole("button", { name: "Load vault items" }));
    await waitFor(() => expect(loadCount).toBe(3));
    expect(screen.getByText(/previously selected vault item is no longer/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save binding" })).toBeDisabled();
    expect(screen.getByLabelText("Binding account name")).toHaveValue("");
  });

  it("updates auto-generated label when switching vault items while preserving custom labels", async () => {
    const firstId = "a".repeat(26);
    const secondId = "b".repeat(26);
    const { client, commands } = makeClient(
      () => configuredStatus(),
      (command) => {
        if (command.kind === "list-items") {
          return {
            kind: "managed-onepassword-items",
            truncated: false,
            items: [
              { id: firstId, title: "First" },
              { id: secondId, title: "Second" },
            ],
          };
        }
        if (command.kind === "save-binding") {
          return {
            kind: "managed-onepassword-binding-saved",
            binding: {
              bindingId: "33333333-3333-4333-8333-333333333333",
              accountId: ACCOUNT_ID,
              displayName: command.displayName,
              allowedOperationIds: command.allowedOperationIds,
              revision: "brev-2",
              updatedAt: NOW,
            },
            replaced: false,
          };
        }
        return { kind: "managed-onepassword-refused", reason: "unavailable", message: "No" };
      },
    );
    const user = userEvent.setup();
    render(<ManagedOnePasswordSettings client={client} />);

    await user.click(await screen.findByRole("button", { name: "Load vault items" }));
    expect(await screen.findByLabelText("Binding account name")).toHaveValue("First");

    // Switching to Second must update the auto-generated label to "Second".
    await user.click(screen.getByRole("combobox", { name: "1Password vault item" }));
    await user.click(await screen.findByRole("option", { name: "Second" }));
    expect(screen.getByLabelText("Binding account name")).toHaveValue("Second");

    await user.click(screen.getByLabelText("Linear API token (Linear)"));
    await user.click(screen.getByRole("button", { name: "Save binding" }));
    await waitFor(() =>
      expect(commands).toContainEqual({
        kind: "save-binding",
        displayName: "Second",
        itemId: secondId,
        fieldId: "credential",
        allowedOperationIds: ["linear-account-check"],
      }),
    );
  });

  it("exposes atomic Retry cleanup (cleanupOnly) when pendingDeletion is true without removing active connections", async () => {
    let pending = true;
    const { client, commands } = makeClient(
      () => ({ ...unconfiguredStatus(), pendingDeletion: pending }),
      (command) => {
        if (command.kind === "remove" && command.cleanupOnly === true) {
          pending = false;
          return { kind: "managed-onepassword-removed" };
        }
        return { kind: "managed-onepassword-refused", reason: "unavailable", message: "No" };
      },
    );
    const user = userEvent.setup();
    render(<ManagedOnePasswordSettings client={client} />);

    const retry = await screen.findByRole("button", { name: "Retry cleanup" });
    expect(retry).toBeEnabled();
    await user.click(retry);

    await waitFor(() =>
      expect(commands).toContainEqual({ kind: "remove", cleanupOnly: true }),
    );
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Retry cleanup" })).not.toBeInTheDocument(),
    );
  });
});
