import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi } from "vitest";
import {
  decodeCommandCredentialBinding,
  type CommandCredentialResult,
} from "@octant/contracts/command-credentials";
import { SettingsDisplayMaskContext } from "../privacy/displayMask";
import { CommandCredentialBindingsSettings } from "./CommandCredentialBindingsSettings";
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const binding = decodeCommandCredentialBinding({
  kind: "command-credential-binding",
  bindingId: id(1),
  revision: 1,
  credentialExecutable: "/usr/local/bin/op",
  credentialExecutableDigest: "b".repeat(64),
  credentialVersion: "2.33.0",
  executableDigest: "a".repeat(64),
  definition: {
    label: "Old host command",
    projectId: id(2),
    executable: "/usr/bin/client",
    args: ["status"],
    directory: "",
    accountId: "a".repeat(26),
    environment: [
      { name: "API_TOKEN", vaultId: "v".repeat(26), itemId: "i".repeat(26), fieldId: "credential" },
    ],
    timeoutMs: 1000,
  },
});
const empty = {
  kind: "command-credential-view" as const,
  bindings: [],
  requests: [],
  receipts: [],
};
describe("reference binding Settings", () => {
  it("hides an expanded binding and an open command form, then submits only the restored draft", async () => {
    const reply = Promise.withResolvers<CommandCredentialResult>();
    const client = {
      read: vi.fn(async () => ({ ...empty, bindings: [binding] })),
      execute: vi.fn(() => reply.promise),
    };
    const user = userEvent.setup();
    const projects = new Map([
      [id(2), "Fixture Project"],
      [id(3), "Private Project"],
    ]);
    const preview = (enabled: boolean) => (
      <SettingsDisplayMaskContext value={{ enabled }}>
        <CommandCredentialBindingsSettings client={client} projectNames={projects} />
      </SettingsDisplayMaskContext>
    );
    const mounted = render(preview(false));
    await user.click(await screen.findByRole("button", { name: "Old host command" }));
    expect(screen.getByText(/\/usr\/bin\/client/)).toHaveTextContent('"status"');
    mounted.rerender(preview(true));
    expect(screen.getByRole("button", { name: "Remove Command 1" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "New command…" })).toBeDisabled();
    expect(document.body.innerHTML).not.toMatch(
      /Old host|Fixture Project|aaaaaa|2\.33\.0|\/usr\/bin|status"/,
    );
    mounted.rerender(preview(false));
    expect(screen.getByText(/\/usr\/bin\/client/)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "New command…" }));
    await user.click(screen.getByRole("combobox"));
    await user.click(await screen.findByRole("option", { name: "Fixture Project" }));
    const fields = [
      ["Command name", "Fixture command"],
      ["Recipient executable", "/opt/FixtureClient"],
      ["Fixed arguments", "FixtureArg\n--next"],
      ["Directory in the Project", "FixtureFolder"],
      ["1Password account ID", "z".repeat(26)],
      [
        "Credential references",
        `FIXTURE_ENV=op://${"v".repeat(26)}/${"i".repeat(26)}/FixtureField`,
      ],
      ["Run timeout", "47"],
    ] as const;
    for (const [label, value] of fields)
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    await user.click(screen.getByRole("combobox"));
    await screen.findByRole("option", { name: "Private Project" });

    mounted.rerender(preview(true));
    expect(document.body.innerHTML).not.toMatch(
      /Fixture|Private Project|Old host|aaaaaa|zzzzzz|vvvvvv|iiiiii|op:\/\//i,
    );
    expect(document.body.innerHTML).not.toContain(id(2));
    expect(screen.getByRole("combobox")).toHaveTextContent("Project hidden");
    for (const [label] of fields) {
      expect(screen.getByLabelText(label)).toHaveValue("••••");
      expect(screen.getByLabelText(label)).toHaveAttribute("readonly");
    }
    expect(screen.getByRole("button", { name: "Save command binding" })).toBeDisabled();
    fireEvent.submit(screen.getByRole("form", { name: "New credential command" }));
    expect(client.execute).not.toHaveBeenCalled();

    mounted.rerender(preview(false));
    expect(screen.getByRole("combobox")).toHaveTextContent("Fixture Project");
    for (const [label, value] of fields) {
      expect(screen.getByLabelText(label)).toHaveValue(label === "Run timeout" ? 47 : value);
    }
    await user.click(screen.getByRole("button", { name: "Save command binding" }));
    expect(client.execute).toHaveBeenCalledWith({
      kind: "save",
      definition: {
        projectId: id(2),
        label: "Fixture command",
        executable: "/opt/FixtureClient",
        args: ["FixtureArg", "--next"],
        directory: "FixtureFolder",
        accountId: "z".repeat(26),
        environment: [
          {
            name: "FIXTURE_ENV",
            vaultId: "v".repeat(26),
            itemId: "i".repeat(26),
            fieldId: "FixtureField",
          },
        ],
        timeoutMs: 47000,
      },
    });
    mounted.rerender(preview(true));
    await act(async () =>
      reply.resolve({
        kind: "command-credential-refused",
        reason: "invalid",
        message: "PrivateFailure for Fixture Project",
      }),
    );
    expect(screen.getByRole("alert")).toHaveTextContent("The credential command request failed.");
    expect(document.body.innerHTML).not.toMatch(/PrivateFailure|Fixture|op:\/\//);
    mounted.rerender(preview(false));
    expect(screen.getByRole("alert")).toHaveTextContent("PrivateFailure for Fixture Project");
    expect(screen.getByLabelText("Command name")).toHaveValue("Fixture command");
    expect(client.read).toHaveBeenCalledOnce();
  });

  it("does not submit a Project that disappeared while hidden or restore a draft on another host", async () => {
    const first = { read: vi.fn(async () => empty), execute: vi.fn() };
    const second = { read: vi.fn(async () => empty), execute: vi.fn() };
    const projects = new Map([[id(2), "Fixture Project"]]);
    const preview = (client: typeof first, enabled: boolean) => (
      <SettingsDisplayMaskContext value={{ enabled }}>
        <CommandCredentialBindingsSettings client={client} projectNames={projects} />
      </SettingsDisplayMaskContext>
    );
    const mounted = render(preview(first, false));
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "New command…" }));
    await user.click(screen.getByRole("combobox"));
    await user.click(await screen.findByRole("option", { name: "Fixture Project" }));
    fireEvent.change(screen.getByLabelText("Command name"), {
      target: { value: "First host only" },
    });
    mounted.rerender(preview(first, true));
    projects.clear();
    mounted.rerender(preview(first, false));
    await user.click(screen.getByRole("button", { name: "Save command binding" }));
    expect(screen.getByRole("combobox")).toHaveAccessibleDescription("Choose a Project.");
    mounted.rerender(preview(first, true));
    mounted.rerender(preview(second, true));
    mounted.rerender(preview(second, false));
    expect(document.body.innerHTML).not.toContain("First host only");
    await user.click(screen.getByRole("button", { name: "New command…" }));
    expect(screen.getByLabelText("Command name")).toHaveValue("");
    expect(first.execute).not.toHaveBeenCalled();
    expect(second.execute).not.toHaveBeenCalled();
  });

  it("discards a delayed mutation from a previous host client", async () => {
    let finish: ((result: CommandCredentialResult) => void) | undefined;
    const execute = vi.fn(
      () =>
        new Promise<CommandCredentialResult>((resolve) => {
          finish = resolve;
        }),
    );
    const old = { read: vi.fn(async () => ({ ...empty, bindings: [binding] })), execute };
    const user = userEvent.setup();
    const projects = new Map([[id(2), "Fixture Project"]]);
    const rendered = render(
      <CommandCredentialBindingsSettings client={old} projectNames={projects} />,
    );
    await user.click(await screen.findByRole("button", { name: "Remove Old host command" }));
    await waitFor(() => expect(execute).toHaveBeenCalledOnce());
    rendered.rerender(
      <CommandCredentialBindingsSettings
        client={{ read: vi.fn(async () => empty), execute: vi.fn() }}
        projectNames={projects}
      />,
    );
    if (finish === undefined) throw Error("Expected deferred removal");
    finish({ ...empty, bindings: [binding] });
    await waitFor(() => expect(screen.queryByText("Old host command")).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: "New command…" })).toBeEnabled();
  });
  it("refuses values or name-based references before submitting a definition", async () => {
    const client = { read: vi.fn(async () => empty), execute: vi.fn() };
    const user = userEvent.setup();
    render(
      <CommandCredentialBindingsSettings
        client={client}
        projectNames={new Map([[id(2), "Fixture Project"]])}
      />,
    );
    // The form waits behind its row, in a dialog.
    expect(screen.queryByLabelText("Command name")).toBeNull();
    await user.click(screen.getByRole("button", { name: "New command…" }));
    // Save is never held grey: pressed with no Project, the field says so.
    await user.click(screen.getByRole("button", { name: "Save command binding" }));
    expect(screen.getByRole("combobox")).toHaveAccessibleDescription("Choose a Project.");
    expect(client.execute).not.toHaveBeenCalled();
    await user.click(screen.getByRole("combobox"));
    await user.click(await screen.findByRole("option", { name: "Fixture Project" }));
    expect(screen.queryByText("Choose a Project.")).toBeNull();
    await user.type(screen.getByLabelText("Command name"), "Fixture");
    await user.type(screen.getByLabelText("Recipient executable"), "/usr/bin/client");
    await user.type(screen.getByLabelText("1Password account ID"), "a".repeat(26));
    await user.type(screen.getByLabelText(/Credential references/), "API_TOKEN=raw-value");
    await user.click(screen.getByRole("button", { name: "Save command binding" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Enter references, never values.");
    expect(client.execute).not.toHaveBeenCalled();
  });
});
