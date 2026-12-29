import { SettingsDisplayMaskContext } from "../privacy/displayMask";
import type { SecretStoresClient } from "@octant/client-runtime/secret-stores-client";
import { decodeSecretStoresResult, type SecretStoresResult } from "@octant/contracts/secret-stores";
import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { GoogleCliAccountSettings } from "./GoogleCliAccountSettings";
const selection = {
  store: "onepassword" as const,
  reference: "op://Private/Google/credential",
  serviceAccountEmail: "commands@example.iam.gserviceaccount.com",
  scopes: ["https://www.googleapis.com/auth/cloud-platform.read-only"],
};
const linkedStore = {
  kind: "onepassword" as const,
  label: "1Password",
  linked: true,
  tool: "ready" as const,
};
const snapshot = (reference: typeof selection | null) =>
  decodeSecretStoresResult({ kind: "secret-stores-google-cli-account", reference });
async function confirm() {
  const user = userEvent.setup();
  await user.type(screen.getByLabelText("Service account email"), selection.serviceAccountEmail);
  await user.type(screen.getByLabelText("Service-account JSON item"), selection.reference);
  await user.click(screen.getByRole("button", { name: "Review Google Cloud account" }));
  await user.click(await screen.findByRole("button", { name: "Use this service account" }));
}
describe("Google account consent is bound to its current host", () => {
  it("requires visible account and scope details to confirm and hides late refusals", async () => {
    const reply = Promise.withResolvers<SecretStoresResult>();
    const client: SecretStoresClient = {
      read: vi.fn(),
      execute: vi.fn(async (command) =>
        command.kind === "read-google-cli-account" ? snapshot(selection) : reply.promise,
      ),
    };
    const preview = (enabled: boolean) => (
      <SettingsDisplayMaskContext value={{ enabled }}>
        <GoogleCliAccountSettings client={client} linkedStore={linkedStore} />
      </SettingsDisplayMaskContext>
    );
    const mounted = render(preview(false));
    await screen.findByRole("button", { name: "Remove Google Cloud account" });
    fireEvent.change(screen.getByLabelText("Service account email"), {
      target: { value: selection.serviceAccountEmail },
    });
    fireEvent.change(screen.getByLabelText("Service-account JSON item"), {
      target: { value: selection.reference },
    });
    fireEvent.click(screen.getByRole("button", { name: "Review Google Cloud account" }));
    const review = await screen.findByRole("dialog");
    expect(review).toHaveTextContent(selection.serviceAccountEmail);
    expect(review).toHaveTextContent(
      "Commands get only the tokens: the service-account key stays in the linked password manager.",
    );
    mounted.rerender(preview(true));
    expect(await screen.findByRole("button", { name: "Use this service account" })).toBeDisabled();
    expect(document.body.innerHTML).not.toMatch(/op:\/\/|commands@|cloud-platform|Private\/Google/);
    expect(screen.getByLabelText("OAuth scopes")).toHaveValue("••••");
    expect(client.execute).toHaveBeenCalledOnce();
    mounted.rerender(preview(false));
    expect(await screen.findByRole("dialog")).toHaveTextContent(selection.scopes.join(" "));
    fireEvent.click(screen.getByRole("button", { name: "Use this service account" }));
    expect(client.execute).toHaveBeenLastCalledWith({
      kind: "point-google-cli-account",
      confirmed: true,
      ...selection,
    });
    mounted.rerender(preview(true));
    await act(async () =>
      reply.resolve({
        kind: "secret-stores-refused",
        reason: "item-missing",
        message: "Missing item in FixtureVault",
      }),
    );
    expect(document.body).toHaveTextContent("The Google Cloud account request failed.");
    expect(document.body.innerHTML).not.toMatch(/FixtureVault|op:\/\/|commands@|cloud-platform/);
    mounted.rerender(preview(false));
    expect(screen.getByLabelText("Service-account JSON item")).toHaveValue(selection.reference);
    expect(screen.getByText("Missing item in FixtureVault")).toBeVisible();
  });

  it("projects account and secret item details without changing the active reference or draft", async () => {
    const client: SecretStoresClient = {
      read: vi.fn(),
      execute: vi.fn(async () => snapshot(selection)),
    };
    const preview = (enabled: boolean) => (
      <SettingsDisplayMaskContext value={{ enabled }}>
        <GoogleCliAccountSettings client={client} linkedStore={linkedStore} />
      </SettingsDisplayMaskContext>
    );
    const mounted = render(preview(false));
    await screen.findByRole("button", { name: "Remove Google Cloud account" });
    const input = screen.getByLabelText("Service account email");
    await userEvent.setup().type(input, "next@example.org");
    mounted.rerender(preview(true));
    expect(mounted.container.innerHTML).not.toMatch(/commands@|next@|Private\/Google/);
    mounted.rerender(preview(false));
    expect(input).toHaveValue("next@example.org");
    expect(mounted.container).toHaveTextContent(selection.reference);
    expect(client.execute).toHaveBeenCalledTimes(1);
  });

  it("does not let an older initial account read erase a subsequently confirmed selection", async () => {
    const old = Promise.withResolvers<SecretStoresResult>();
    const client: SecretStoresClient = {
      read: vi.fn(),
      execute: vi.fn(async (command) =>
        command.kind === "read-google-cli-account" ? old.promise : snapshot(selection),
      ),
    };
    render(<GoogleCliAccountSettings client={client} linkedStore={linkedStore} />);
    await confirm();
    await screen.findByRole("button", { name: "Remove Google Cloud account" });
    await act(async () => old.resolve(snapshot(null)));
    expect(screen.getByRole("button", { name: "Remove Google Cloud account" })).toBeVisible();
  });
  it("hides a previous host's delayed account metadata immediately after the client changes", async () => {
    const old = Promise.withResolvers<SecretStoresResult>();
    const client: SecretStoresClient = { read: vi.fn(), execute: vi.fn(async () => old.promise) };
    const current: SecretStoresClient = {
      read: vi.fn(),
      execute: vi.fn(async () => snapshot(null)),
    };
    const mounted = render(<GoogleCliAccountSettings client={client} linkedStore={linkedStore} />);
    mounted.rerender(<GoogleCliAccountSettings client={current} linkedStore={linkedStore} />);
    await act(async () => old.resolve(snapshot(selection)));
    expect(screen.queryByText(new RegExp(selection.serviceAccountEmail))).toBeNull();
    expect(screen.queryByRole("button", { name: "Remove Google Cloud account" })).toBeNull();
  });
  it("keeps the draft and reports uncertainty when Save returns another result kind", async () => {
    const client: SecretStoresClient = {
      read: vi.fn(),
      execute: vi.fn(async (command) =>
        command.kind === "read-google-cli-account"
          ? snapshot(null)
          : decodeSecretStoresResult({
              kind: "secret-stores-view",
              brokerAvailable: true,
              stores: [],
            }),
      ),
    };
    render(<GoogleCliAccountSettings client={client} linkedStore={linkedStore} />);
    await confirm();
    expect(await screen.findByText(/The account change was not confirmed/)).toBeVisible();
    expect(screen.getByLabelText("Service account email")).toHaveValue(
      selection.serviceAccountEmail,
    );
    expect(screen.queryByRole("button", { name: "Remove Google Cloud account" })).toBeNull();
  });
});
