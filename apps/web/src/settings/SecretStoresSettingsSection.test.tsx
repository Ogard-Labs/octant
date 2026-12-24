import type { SecretStoresClient } from "@octant/client-runtime/secret-stores-client";
import { decodeProviderInstanceId } from "@octant/contracts";
import {
  decodeSecretStoresResult,
  type SecretStoresCommand,
  type SecretStoresResult,
} from "@octant/contracts/secret-stores";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ProviderLinkedKeyEditor } from "../providers/ProviderLinkedKeyEditor";
import { SecretStoresClientContext } from "./SecretStoresClientContext";
import { SecretStoresSettingsSection } from "./SecretStoresSettingsSection";

const REFERENCE = "op://Private/Gateway key/credential";
const instanceId = decodeProviderInstanceId("80000000-0000-4000-8000-000000000501");

function viewOf(linked: boolean, tool: "ready" | "locked" = "ready", brokerAvailable = true) {
  return decodeSecretStoresResult({
    kind: "secret-stores-view",
    brokerAvailable,
    stores: brokerAvailable
      ? [
          {
            kind: "onepassword",
            label: "1Password",
            linked,
            ...(linked ? { linkedAt: "2026-10-31T10:00:00.000Z" } : {}),
            tool,
          },
        ]
      : [],
  });
}

function fakeClient(
  initial: SecretStoresResult,
  answer: (command: SecretStoresCommand) => SecretStoresResult = () => initial,
) {
  const commands: SecretStoresCommand[] = [];
  const client: SecretStoresClient = {
    read: vi.fn(async () => initial),
    execute: vi.fn(async (command) => {
      // Reading the AWS command line's items is a read, kept out like `read`.
      if (!command.kind.startsWith("read-")) commands.push(command);
      return answer(command);
    }),
  };
  return { client, commands };
}

describe("SecretStoresSettingsSection", () => {
  it("requires explicit Google account/scope consent before configuring the command channel", async () => {
    const selection = {
      store: "onepassword" as const,
      reference: "op://Private/Google/service account JSON",
      serviceAccountEmail: "commands@example.iam.gserviceaccount.com",
      scopes: ["https://www.googleapis.com/auth/cloud-platform.read-only"],
    };
    let configured: typeof selection | null = null;
    const { client, commands } = fakeClient(viewOf(true), (command) => {
      if (command.kind === "read-aws-cli-key")
        return decodeSecretStoresResult({ kind: "secret-stores-aws-cli-key", reference: null });
      if (command.kind === "point-google-cli-account") configured = selection;
      if (command.kind === "clear-google-cli-account") configured = null;
      return decodeSecretStoresResult({
        kind: "secret-stores-google-cli-account",
        reference: configured,
      });
    });
    const user = userEvent.setup();
    render(<SecretStoresSettingsSection client={client} />);
    await user.type(
      await screen.findByLabelText("Service account email"),
      selection.serviceAccountEmail,
    );
    await user.type(screen.getByLabelText("Service-account JSON item"), selection.reference);
    await user.click(screen.getByRole("button", { name: "Review Google Cloud account" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Use this service account for commands?",
    });
    expect(dialog).toHaveTextContent(selection.serviceAccountEmail);
    expect(dialog).toHaveTextContent("https://www.googleapis.com/auth/cloud-platform.read-only");
    expect(commands).toEqual([]);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(commands).toEqual([]);
    await user.click(screen.getByRole("button", { name: "Review Google Cloud account" }));
    await user.click(await screen.findByRole("button", { name: "Use this service account" }));
    await waitFor(() =>
      expect(commands).toContainEqual({
        kind: "point-google-cli-account",
        confirmed: true,
        ...selection,
      }),
    );
    expect(
      await screen.findByRole("button", { name: "Remove Google Cloud account" }),
    ).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "Remove Google Cloud account" }));
    await waitFor(() => expect(commands).toContainEqual({ kind: "clear-google-cli-account" }));
  });

  it("points the AWS command line at two items, shows where its key comes from, and removes it", async () => {
    const pointer = {
      store: "onepassword" as const,
      accessKeyIdReference: "op://Private/AWS/access key id",
      secretAccessKeyReference: "op://Private/AWS/secret access key",
    };
    let current: typeof pointer | null = null;
    const { client, commands } = fakeClient(viewOf(true), (command) => {
      if (command.kind === "point-aws-cli-key") current = pointer;
      if (command.kind === "clear-aws-cli-key") current = null;
      return decodeSecretStoresResult({ kind: "secret-stores-aws-cli-key", reference: current });
    });
    const user = userEvent.setup();
    render(<SecretStoresSettingsSection client={client} />);

    expect(
      await screen.findByText("Not set, so commands get no AWS credentials from Octant."),
    ).toBeInTheDocument();
    await user.type(screen.getByLabelText("Access key ID item"), pointer.accessKeyIdReference);
    await user.type(
      screen.getByLabelText("Secret access key item"),
      pointer.secretAccessKeyReference,
    );
    await user.click(screen.getByRole("button", { name: "Use these items" }));

    expect(
      await screen.findByText(
        `Set: the key ID comes from ${pointer.accessKeyIdReference} and the secret key from ${pointer.secretAccessKeyReference}.`,
      ),
    ).toBeInTheDocument();
    expect(commands).toContainEqual({ kind: "point-aws-cli-key", ...pointer });

    await user.click(screen.getByRole("button", { name: "Remove" }));
    expect(
      await screen.findByText("Not set, so commands get no AWS credentials from Octant."),
    ).toBeInTheDocument();
  });

  it("says why the AWS command line's items were refused", async () => {
    const { client } = fakeClient(viewOf(true), (command) =>
      command.kind === "read-google-cli-account"
        ? decodeSecretStoresResult({ kind: "secret-stores-google-cli-account", reference: null })
        : command.kind === "read-aws-cli-key"
          ? decodeSecretStoresResult({ kind: "secret-stores-aws-cli-key", reference: null })
          : decodeSecretStoresResult({
              kind: "secret-stores-refused",
              reason: "item-missing",
              message: "No item with that reference was found in the secret store.",
            }),
    );
    const user = userEvent.setup();
    render(<SecretStoresSettingsSection client={client} />);

    await user.type(await screen.findByLabelText("Access key ID item"), "op://Private/AWS/id");
    await user.type(screen.getByLabelText("Secret access key item"), "op://Private/AWS/gone");
    await user.click(screen.getByRole("button", { name: "Use these items" }));

    expect(
      await screen.findByText("No item with that reference was found in the secret store."),
    ).toBeInTheDocument();
  });

  it("says linking happens on the host when this client is not on it", () => {
    render(<SecretStoresSettingsSection client={undefined} />);
    expect(
      screen.getByText("Link a secret store in the Octant app on the computer running Octant."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("says plainly that a host with no keychain Octant can use cannot link a store", async () => {
    const { client } = fakeClient(viewOf(false, "ready", false));
    render(<SecretStoresSettingsSection client={client} />);
    expect(await screen.findByText(/no keychain Octant can use/)).toBeVisible();
    expect(screen.queryByRole("button", { name: /Link/ })).not.toBeInTheDocument();
  });

  it("is one group with one button until a store is linked, and one list after", async () => {
    const user = userEvent.setup();
    const { client } = fakeClient(viewOf(false), (command) =>
      command.kind === "link-store" ? viewOf(true) : viewOf(false),
    );
    render(<SecretStoresSettingsSection client={client} />);
    expect(await screen.findByText("Use the password manager you already have")).toBeVisible();
    expect(screen.getAllByRole("button")).toHaveLength(1);
    expect(screen.queryByRole("textbox")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Link 1Password" }));
    expect(await screen.findByRole("heading", { name: "Linked secret stores" })).toBeVisible();
    expect(screen.queryByText("Use the password manager you already have")).toBeNull();
    expect(screen.getByRole("textbox", { name: "Item reference" })).toBeVisible();
  });

  it("links the store, and shows why a locked one was not linked", async () => {
    const user = userEvent.setup();
    const { client, commands } = fakeClient(viewOf(false), (command) =>
      command.kind === "link-store"
        ? decodeSecretStoresResult({
            kind: "secret-stores-refused",
            reason: "store-locked",
            message: "The secret store is locked. Unlock it, then try again.",
          })
        : viewOf(false),
    );
    render(<SecretStoresSettingsSection client={client} />);
    await user.click(await screen.findByRole("button", { name: "Link 1Password" }));
    expect(commands).toEqual([{ kind: "link-store", store: "onepassword" }]);
    expect(
      await screen.findByText("The secret store is locked. Unlock it, then try again."),
    ).toBeVisible();
  });

  it("unlinks only after a confirmation that names what stops working", async () => {
    const user = userEvent.setup();
    const { client, commands } = fakeClient(viewOf(true), (command) =>
      command.kind === "unlink-store" ? viewOf(false) : viewOf(true),
    );
    render(<SecretStoresSettingsSection client={client} />);
    await user.click(await screen.findByRole("button", { name: "Unlink" }));
    expect(commands).toEqual([]);
    expect(screen.getByText(/stop getting their key until you link it again/)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Unlink 1Password" }));
    await waitFor(() => expect(commands).toEqual([{ kind: "unlink-store", store: "onepassword" }]));
    expect(await screen.findByRole("button", { name: "Link 1Password" })).toBeVisible();
  });

  it("checks an item and reports found or locked without ever showing a value", async () => {
    const user = userEvent.setup();
    let outcome: "found" | "locked" = "found";
    const { client } = fakeClient(viewOf(true), (command) =>
      command.kind === "check-reference"
        ? decodeSecretStoresResult({
            kind: "secret-stores-checked",
            store: "onepassword",
            outcome,
          })
        : viewOf(true),
    );
    render(<SecretStoresSettingsSection client={client} />);
    const input = await screen.findByRole("textbox", { name: "Item reference" });
    await user.type(input, REFERENCE);
    await user.click(screen.getByRole("button", { name: "Check" }));
    expect(await screen.findByText("Found. Octant can read this item.")).toBeVisible();
    outcome = "locked";
    await user.click(screen.getByRole("button", { name: "Check" }));
    expect(
      await screen.findByText("The store is locked. Unlock it, then check again."),
    ).toBeVisible();
  });
});

describe("ProviderLinkedKeyEditor", () => {
  function renderEditor(client: SecretStoresClient, onChanged = vi.fn()) {
    render(
      <SecretStoresClientContext.Provider value={client}>
        <ProviderLinkedKeyEditor
          displayName="Private gateway"
          instanceId={instanceId}
          onChanged={onChanged}
        />
      </SecretStoresClientContext.Provider>,
    );
    return onChanged;
  }
  const reference = (value: null | { store: "onepassword"; reference: string }) =>
    decodeSecretStoresResult({
      kind: "secret-stores-provider-reference",
      instanceId,
      reference: value,
    });

  it("shows nothing when no store is linked and no item is set", async () => {
    const { client } = fakeClient(viewOf(false), () => reference(null));
    renderEditor(client);
    await waitFor(() => expect(client.read).toHaveBeenCalled());
    expect(screen.queryByText("Key from a secret store")).not.toBeInTheDocument();
  });

  it("points the key at an item, then shows the address and offers to change or remove it", async () => {
    const user = userEvent.setup();
    let current: null | { store: "onepassword"; reference: string } = null;
    const { client, commands } = fakeClient(viewOf(true), (command) => {
      if (command.kind === "point-provider-key") {
        current = { store: command.store, reference: command.reference };
      }
      if (command.kind === "clear-provider-key-reference") current = null;
      return reference(current);
    });
    const onChanged = renderEditor(client);
    await user.type(
      await screen.findByRole("textbox", { name: "Item reference in 1Password" }),
      REFERENCE,
    );
    await user.click(screen.getByRole("button", { name: "Use this item" }));
    expect(await screen.findByText(REFERENCE)).toBeVisible();
    expect(commands.at(-1)).toEqual({
      kind: "point-provider-key",
      instanceId,
      store: "onepassword",
      reference: REFERENCE,
    });
    expect(onChanged).toHaveBeenLastCalledWith("stored");

    await user.click(screen.getByRole("button", { name: "Remove the item for Private gateway" }));
    await waitFor(() => expect(onChanged).toHaveBeenLastCalledWith("missing"));
    expect(commands.at(-1)).toEqual({ kind: "clear-provider-key-reference", instanceId });
  });

  it("shows the host's reason when it refuses the item", async () => {
    const user = userEvent.setup();
    const { client } = fakeClient(viewOf(true), (command) =>
      command.kind === "point-provider-key"
        ? decodeSecretStoresResult({
            kind: "secret-stores-refused",
            reason: "item-missing",
            message: "No item with that reference was found in the secret store.",
          })
        : reference(null),
    );
    renderEditor(client);
    await user.type(
      await screen.findByRole("textbox", { name: "Item reference in 1Password" }),
      REFERENCE,
    );
    await user.click(screen.getByRole("button", { name: "Use this item" }));
    expect(
      await screen.findByText("No item with that reference was found in the secret store."),
    ).toBeVisible();
  });
});
