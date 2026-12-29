import type { SecretStoresClient } from "@octant/client-runtime/secret-stores-client";
import { decodeProviderInstanceId } from "@octant/contracts";
import {
  decodeSecretStoresResult,
  type SecretStoresCommand,
  type SecretStoresResult,
  type SecretStoreToolState,
} from "@octant/contracts/secret-stores";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { SettingsDisplayMaskContext } from "../privacy/displayMask";
import { ProviderLinkedKeyEditor } from "../providers/ProviderLinkedKeyEditor";
import { SecretStoresClientContext } from "./SecretStoresClientContext";
import { SecretStoresSettingsSection } from "./SecretStoresSettingsSection";

const REFERENCE = "op://Private/Gateway key/credential";
const instanceId = decodeProviderInstanceId("80000000-0000-4000-8000-000000000501");

function viewOf(
  linked: boolean,
  tool: SecretStoreToolState = "ready",
  brokerAvailable = true,
  label = "1Password",
) {
  return decodeSecretStoresResult({
    kind: "secret-stores-view",
    brokerAvailable,
    stores: brokerAvailable
      ? [
          {
            kind: "onepassword",
            label,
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
  answer: (command: SecretStoresCommand) => SecretStoresResult | Promise<SecretStoresResult> = () =>
    initial,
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
  it("holds item and AWS drafts while masked, including late reads and refusals", async () => {
    const read = Promise.withResolvers<SecretStoresResult>();
    const replace = Promise.withResolvers<SecretStoresResult>();
    const { client, commands } = fakeClient(viewOf(true), (command) => {
      if (command.kind === "read-aws-cli-key") return read.promise;
      if (command.kind === "point-aws-cli-key") return replace.promise;
      return { kind: "secret-stores-google-cli-account", reference: null };
    });
    const preview = (enabled: boolean) => (
      <SettingsDisplayMaskContext value={{ enabled }}>
        <SecretStoresSettingsSection client={client} />
      </SettingsDisplayMaskContext>
    );
    const mounted = render(preview(false));
    const item = await screen.findByLabelText("Item reference");
    const access = screen.getByLabelText("Access key ID item");
    const secret = screen.getByLabelText("Secret access key item");
    fireEvent.change(item, { target: { value: "PartialItem" } });
    fireEvent.change(access, { target: { value: "op://DraftVault/Cloud/id" } });
    fireEvent.change(secret, { target: { value: "op://DraftVault/Cloud/key" } });

    mounted.rerender(preview(true));
    await act(async () =>
      read.resolve({
        kind: "secret-stores-aws-cli-key",
        reference: {
          store: "onepassword",
          accessKeyIdReference: "op://SavedVault/Cloud/id",
          secretAccessKeyReference: "op://SavedVault/Cloud/key",
        },
      }),
    );
    expect(screen.getByText("Key pair set. Item references are hidden.")).toBeVisible();
    expect(document.body.innerHTML).not.toMatch(/op:\/\/|PartialItem|DraftVault|SavedVault/);
    for (const field of [item, access, secret]) {
      expect(field).toHaveValue("••••");
      expect(field).toHaveAttribute("readonly");
    }
    for (const name of ["Check", "Replace", "Remove"]) {
      expect(screen.getByRole("button", { name })).toBeDisabled();
    }
    fireEvent.submit(screen.getByRole("form", { name: "Check an item" }));
    fireEvent.submit(screen.getByRole("form", { name: "AWS command line" }));
    expect(commands).toEqual([]);

    mounted.rerender(preview(false));
    expect(item).toHaveValue("PartialItem");
    expect(access).toHaveValue("op://DraftVault/Cloud/id");
    expect(secret).toHaveValue("op://DraftVault/Cloud/key");
    expect(document.body).toHaveTextContent("op://SavedVault/Cloud/key");
    fireEvent.click(screen.getByRole("button", { name: "Replace" }));
    expect(commands).toEqual([
      {
        kind: "point-aws-cli-key",
        store: "onepassword",
        accessKeyIdReference: "op://DraftVault/Cloud/id",
        secretAccessKeyReference: "op://DraftVault/Cloud/key",
      },
    ]);
    mounted.rerender(preview(true));
    await act(async () =>
      replace.resolve({
        kind: "secret-stores-refused",
        reason: "item-missing",
        message: "UnknownAccount could not find DraftVault",
      }),
    );
    expect(screen.getByText("The AWS key pair could not be changed.")).toBeVisible();
    expect(document.body.innerHTML).not.toMatch(/UnknownAccount|DraftVault|SavedVault/);
    mounted.rerender(preview(false));
    expect(screen.getByText("UnknownAccount could not find DraftVault")).toBeVisible();
    expect(client.read).toHaveBeenCalledOnce();
  });

  it("withholds the store label in an open unlink confirmation until it can be reviewed", async () => {
    const { client, commands } = fakeClient(viewOf(true, "ready", true, "FixtureStore"));
    const preview = (enabled: boolean) => (
      <SettingsDisplayMaskContext value={{ enabled }}>
        <SecretStoresSettingsSection client={client} />
      </SettingsDisplayMaskContext>
    );
    const mounted = render(preview(false));
    fireEvent.click(await screen.findByRole("button", { name: "Unlink" }));
    await screen.findByRole("dialog", { name: "Unlink FixtureStore?" });
    mounted.rerender(preview(true));
    expect(document.body.innerHTML).not.toContain("FixtureStore");
    expect(await screen.findByRole("button", { name: "Unlink 1Password" })).toBeDisabled();
    expect(commands).toEqual([]);
    mounted.rerender(preview(false));
    fireEvent.click(await screen.findByRole("button", { name: "Unlink FixtureStore" }));
    await waitFor(() => expect(commands).toEqual([{ kind: "unlink-store", store: "onepassword" }]));
  });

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
              message: "No item with that reference was found in the password manager.",
            }),
    );
    const user = userEvent.setup();
    render(<SecretStoresSettingsSection client={client} />);

    await user.type(await screen.findByLabelText("Access key ID item"), "op://Private/AWS/id");
    await user.type(screen.getByLabelText("Secret access key item"), "op://Private/AWS/gone");
    await user.click(screen.getByRole("button", { name: "Use these items" }));

    expect(
      await screen.findByText("No item with that reference was found in the password manager."),
    ).toBeInTheDocument();
  });

  it("says linking happens on the host when this client is not on it", () => {
    render(<SecretStoresSettingsSection client={undefined} />);
    expect(
      screen.getByText("Link a password manager in the Octant app on the computer running Octant."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("says plainly that a host with no keychain cannot link a password manager, and where one can", async () => {
    const { client } = fakeClient(viewOf(false, "ready", false));
    render(<SecretStoresSettingsSection client={client} />);
    expect(await screen.findByText("This computer cannot link a password manager")).toBeVisible();
    expect(screen.getByText(/link 1Password in the Octant app on a Mac/)).toBeVisible();
    // One word for the tool the person knows: the page's own line says password manager.
    expect(screen.queryByText(/secret store|keychain/i)).toBeNull();
    expect(screen.queryByRole("button", { name: /Link/ })).not.toBeInTheDocument();
  });

  it("names one thing to link first in both command lines left set up", async () => {
    const { client } = fakeClient(viewOf(false), (command) =>
      decodeSecretStoresResult(
        command.kind === "read-aws-cli-key"
          ? {
              kind: "secret-stores-aws-cli-key",
              reference: {
                store: "onepassword",
                accessKeyIdReference: "op://Private/AWS/access key id",
                secretAccessKeyReference: "op://Private/AWS/secret access key",
              },
            }
          : {
              kind: "secret-stores-google-cli-account",
              reference: {
                store: "onepassword",
                reference: REFERENCE,
                serviceAccountEmail: "octant@example.iam.gserviceaccount.com",
                scopes: ["https://www.googleapis.com/auth/cloud-platform.read-only"],
              },
            },
      ),
    );
    render(<SecretStoresSettingsSection client={client} />);
    const row = async (label: string) =>
      (await screen.findByLabelText(label)).closest("[data-setting-id]");
    for (const label of ["Access key ID item", "Secret access key item"]) {
      expect(await row(label)).toHaveTextContent("Link a password manager first.");
    }
    expect(await row("Service-account JSON item")).toHaveTextContent(
      "Link a password manager first.",
    );
    expect(screen.queryByText(/Link a store/)).toBeNull();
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
    expect(await screen.findByRole("heading", { name: "Linked password manager" })).toBeVisible();
    expect(screen.queryByText("Use the password manager you already have")).toBeNull();
    expect(screen.getByRole("textbox", { name: "Item reference" })).toBeVisible();
  });

  it.each([
    { linked: false, tool: "unavailable" as const, says: "Octant could not reach 1Password." },
    { linked: true, tool: "locked" as const, says: "1Password is locked. Unlock it first." },
  ])("says why a store cannot answer on a line of its own, and asks again: $tool", async (row) => {
    const user = userEvent.setup();
    const { client } = fakeClient(viewOf(row.linked, row.tool));
    render(<SecretStoresSettingsSection client={client} />);
    expect((await screen.findByText(row.says)).closest(".callout")).toHaveTextContent(
      `${row.says}Retry`,
    );

    vi.mocked(client.read).mockResolvedValue(viewOf(row.linked));
    await user.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(screen.queryByText(row.says)).toBeNull());
    expect(client.read).toHaveBeenCalledTimes(2);
  });

  it("offers to read the stores again when the computer could not", async () => {
    const user = userEvent.setup();
    const { client } = fakeClient(viewOf(false));
    vi.mocked(client.read).mockRejectedValueOnce(new Error("offline"));
    render(<SecretStoresSettingsSection client={client} />);
    expect(
      await screen.findByText("Octant could not read the password manager link on this computer."),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("button", { name: "Link 1Password" })).toBeVisible();
  });

  it("links the store, and shows why a locked one was not linked", async () => {
    const user = userEvent.setup();
    const { client, commands } = fakeClient(viewOf(false), (command) =>
      command.kind === "link-store"
        ? decodeSecretStoresResult({
            kind: "secret-stores-refused",
            reason: "store-locked",
            message: "The password manager is locked. Unlock it, then try again.",
          })
        : viewOf(false),
    );
    render(<SecretStoresSettingsSection client={client} />);
    await user.click(await screen.findByRole("button", { name: "Link 1Password" }));
    expect(commands).toEqual([{ kind: "link-store", store: "onepassword" }]);
    expect(
      await screen.findByText("The password manager is locked. Unlock it, then try again."),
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
      await screen.findByText("The password manager is locked. Unlock it, then check again."),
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

  it("masks the saved provider item, button names, a late error and an in-progress edit", async () => {
    const checked = Promise.withResolvers<SecretStoresResult>();
    const { client, commands } = fakeClient(
      viewOf(true, "ready", true, "FixtureStore"),
      (command) => {
        if (command.kind === "check-reference") return checked.promise;
        return reference({
          store: "onepassword",
          reference: command.kind === "point-provider-key" ? command.reference : REFERENCE,
        });
      },
    );
    const preview = (enabled: boolean) => (
      <SettingsDisplayMaskContext value={{ enabled }}>
        <SecretStoresClientContext value={client}>
          <ProviderLinkedKeyEditor displayName="FixtureProvider" instanceId={instanceId} />
        </SecretStoresClientContext>
      </SettingsDisplayMaskContext>
    );
    const mounted = render(preview(false));
    expect(await screen.findByText(REFERENCE)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Check the item for FixtureProvider" }));
    mounted.rerender(preview(true));
    await act(async () =>
      checked.reject(new Error("FixtureStore refused the item for FixtureProvider")),
    );
    expect(screen.getByText("The provider key request failed.")).toBeVisible();
    expect(document.body.innerHTML).not.toMatch(/FixtureStore|FixtureProvider|op:\/\/|Gateway key/);
    expect(screen.getByText("••••")).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Remove the item for this provider" }),
    ).toBeDisabled();

    mounted.rerender(preview(false));
    fireEvent.click(screen.getByRole("button", { name: "Change the item for FixtureProvider" }));
    const item = screen.getByLabelText("Item reference in FixtureStore");
    expect(item).toHaveValue(REFERENCE);
    const draft = "op://DraftVault/New item/key";
    fireEvent.change(item, { target: { value: draft } });
    mounted.rerender(preview(true));
    expect(document.body.innerHTML).not.toMatch(/FixtureStore|FixtureProvider|op:\/\/|DraftVault/);
    expect(item).toHaveValue("••••");
    expect(item).toHaveAttribute("readonly");
    expect(screen.getByRole("button", { name: "Use this item" })).toBeDisabled();
    fireEvent.submit(screen.getByRole("form"));
    expect(commands).toEqual([
      { kind: "check-reference", store: "onepassword", reference: REFERENCE },
    ]);
    mounted.rerender(preview(false));
    expect(item).toHaveValue(draft);
    fireEvent.click(screen.getByRole("button", { name: "Use this item" }));
    expect(await screen.findByText(draft)).toBeVisible();
    expect(commands.at(-1)).toEqual({
      kind: "point-provider-key",
      instanceId,
      store: "onepassword",
      reference: draft,
    });
    expect(client.read).toHaveBeenCalledOnce();
  });

  it("shows nothing when no store is linked and no item is set", async () => {
    const { client } = fakeClient(viewOf(false), () => reference(null));
    renderEditor(client);
    await waitFor(() => expect(client.read).toHaveBeenCalled());
    expect(screen.queryByText("Key from a password manager")).not.toBeInTheDocument();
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
    expect(
      await screen.findByRole("heading", { name: "Key from a password manager" }),
    ).toBeVisible();
    await user.type(
      screen.getByRole("textbox", { name: "Item reference in 1Password" }),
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
            message: "No item with that reference was found in the password manager.",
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
      await screen.findByText("No item with that reference was found in the password manager."),
    ).toBeVisible();
  });
});
