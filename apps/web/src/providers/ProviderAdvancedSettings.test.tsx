import { decodeProviderInstance, type ProviderInstance } from "@octant/contracts";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ProviderAdvancedSettings } from "./ProviderAdvancedSettings";

const endpoint: ProviderInstance = decodeProviderInstance({
  id: "80000000-0000-4000-8000-000000000301",
  driverKind: "ollama",
  displayName: "Local models",
  enabled: true,
  environmentPolicy: "inherit-host",
  version: 1,
  configuration: { kind: "ollama-native-http", baseUrl: "http://127.0.0.1:11434" },
  createdAt: "2026-07-14T12:00:00.000Z",
  updatedAt: "2026-07-14T12:00:00.000Z",
});

function base() {
  return {
    busy: false,
    defaults: { permissionPersistence: "current-session" as const, version: 0 as never },
    instances: [] as ReadonlyArray<ProviderInstance>,
    onChangeBinary: vi.fn(async () => true),
    onPermissionPersistenceChange: vi.fn(async () => true),
    showManagedOpenCodeUpdate: false,
  };
}

function fold(): HTMLDetailsElement {
  const details = screen.getByText("Advanced", { selector: ".setfold__title" }).closest("details");
  if (details === null) throw new Error("Advanced is not a fold");
  return details;
}

describe("ProviderAdvancedSettings", () => {
  it("is one closed fold that holds the host's defaults", async () => {
    render(<ProviderAdvancedSettings {...base()} />);
    expect(fold().open).toBe(false);
    fireEvent.click(screen.getByText("Advanced", { selector: ".setfold__title" }));
    await vi.waitFor(() => expect(fold().open).toBe(true));
    expect(screen.getByRole("combobox", { name: "How long approvals last" })).toBeVisible();
  });

  // Neither value keeps an answer for the Project, so neither choice says so.
  it.each([
    ["current-session", "Up to the whole session"],
    ["project-default", "One action at a time"],
  ] as const)("names what the %s value does with an approval", (value, choice) => {
    const props = base();
    render(
      <ProviderAdvancedSettings
        {...props}
        defaults={{ ...props.defaults, permissionPersistence: value }}
      />,
    );
    const select = screen.getByRole("combobox", { name: "How long approvals last", hidden: true });
    expect(select).toHaveTextContent(choice);
    const row = select.closest<HTMLElement>("[data-setting-id]");
    expect(row).toHaveTextContent(
      "Whether you can approve something for the rest of a session or one action at a time.",
    );
    expect(row?.textContent).not.toMatch(/remember/i);
    expect(row).toHaveTextContent(
      "With Up to the whole session, cards in folder threads and the cards of agents can also offer Allow for this session.",
    );
    // Who follows neither choice, whichever is chosen.
    expect(row).toHaveTextContent(
      "General threads and Octant's own agent can offer that with either choice.",
    );
    expect(row).toHaveTextContent(
      "OpenCode running as itself still saves to its own settings what you approve in folder threads, and the card says so.",
    );
    expect(row).not.toHaveTextContent("can last its whole session");
    // What the shorter choice costs an agent that has no one-call answer.
    expect(row).toHaveTextContent(
      "What an agent on Google Antigravity asks for is then refused, as under Strict, because it takes no answer for one action.",
    );
  });

  it("offers the first model endpoint only while there is none", async () => {
    const onAddEndpoint = vi.fn();
    const { rerender } = render(
      <ProviderAdvancedSettings {...base()} onAddEndpoint={onAddEndpoint} />,
    );
    fireEvent.click(screen.getByText("Advanced", { selector: ".setfold__title" }));
    await userEvent.click(await screen.findByRole("button", { name: "Add endpoint" }));
    expect(onAddEndpoint).toHaveBeenCalledOnce();

    rerender(
      <ProviderAdvancedSettings {...base()} instances={[endpoint]} onAddEndpoint={onAddEndpoint} />,
    );
    // With one, Model endpoints is a section of its own on the page.
    expect(screen.queryByRole("button", { name: "Add endpoint" })).toBeNull();
  });

  it("shows an opened catalog entry without the rows that lead to it", () => {
    render(
      <ProviderAdvancedSettings {...base()} catalog={<p>Provider setup</p>} catalogEntryOpen>
        <p>Other settings</p>
      </ProviderAdvancedSettings>,
    );
    expect(screen.getByText("Other settings").closest("[hidden]")).not.toBeNull();
    expect(screen.getByText("Provider setup").closest("[hidden]")).toBeNull();
  });
});
