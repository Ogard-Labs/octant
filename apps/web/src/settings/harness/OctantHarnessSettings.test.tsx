import type { OctantInstructionsClient } from "@octant/client-runtime/octant-instructions-client";
import type { BlockedToolsClient } from "@octant/client-runtime/blocked-tools-client";
import {
  NativeHarnessClientFailure,
  type NativeHarnessClient,
} from "@octant/client-runtime/native-harness-client";
import {
  DEFAULT_NATIVE_HARNESS_ROUTING_SETTINGS,
  type ProviderInstance,
  type SettingsSettingId,
} from "@octant/contracts";
import {
  decodeBlockedToolsSettings,
  type BlockedToolsCommand,
  type BlockedToolsResult,
  type BlockedToolsSettings,
} from "@octant/contracts/blocked-tools";
import type {
  HarnessInstructionsView,
  OctantInstructionsCommand,
  OctantInstructionsResult,
} from "@octant/contracts/octant-instructions";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { providerSettingsViewProps } from "../../providers/providerSettingsViewProps";
import type { ProviderController } from "../../providers/useProviderController";
import {
  GATEWAY,
  harnessControl,
  harnessProviders,
  LOCAL,
  OLDER_HARNESS,
} from "./harness.test-support";
import { SettingsLinkedSetting } from "../primitives";
import type { OctantHarnessControl } from "./harnessPage";
import { OctantHarnessSettings } from "./OctantHarnessSettings";

const PARTS = ["Endpoints", "Models", "Advisor", "Instructions", "Tools", "Limits"];

function instructionsView(
  instructions = "",
  facts: Partial<HarnessInstructionsView> = {},
): HarnessInstructionsView {
  return { kind: "harness-instructions", instructions, version: 2, canChange: true, ...facts };
}

/** The computer's text for the harness: what it holds, and what a change answers. */
function instructions(
  held: HarnessInstructionsView = instructionsView(),
  answer: (text: string) => OctantInstructionsResult = (text) =>
    instructionsView(text, { version: 3 }),
) {
  const change = vi.fn(async (command: OctantInstructionsCommand) =>
    answer(command.kind === "change-harness-instructions" ? command.instructions : ""),
  );
  const readHarness = vi.fn(async (): Promise<OctantInstructionsResult> => held);
  const unasked = async (): Promise<never> => {
    throw new Error("Not asked for on this page.");
  };
  const client: OctantInstructionsClient = {
    read: unasked,
    readProject: unasked,
    readHarness,
    change,
  };
  return { client, change, readHarness };
}

const blockedFor = (
  harnessTools: ReadonlyArray<string>,
  version: number,
  tools: ReadonlyArray<unknown> = [],
): BlockedToolsSettings =>
  decodeBlockedToolsSettings({ kind: "blocked-tools-settings", tools, harnessTools, version });

/** A computer's blocked tools, kept as the host keeps them: each change moves the version on. */
function blockedTools(initial = blockedFor([], 0)) {
  let held = initial;
  const settings = vi.fn(async () => held);
  const change = vi.fn(async (command: BlockedToolsCommand): Promise<BlockedToolsResult> => {
    if (command.kind !== "set-provider-tool-blocked") throw new Error("Not one of these.");
    if (command.expectedVersion !== held.version) {
      return {
        kind: "blocked-tools-refused",
        reason: "stale-version",
        message: "The blocked tools changed in another window.",
      };
    }
    const names = (held.harnessTools ?? []).filter((name) => name !== command.tool);
    held = blockedFor(command.blocked ? [...names, command.tool] : names, held.version + 1);
    return { kind: "blocked-tools-settings", settings: held };
  });
  return {
    client: { settings, change } satisfies BlockedToolsClient,
    change,
    /** Another window got in first. */
    elsewhere: (next: BlockedToolsSettings) => {
      held = next;
    },
  };
}

/** Of the routing client, the Advisor asks for the roles alone. */
const routingClient = {
  routing: async () => ({
    ...DEFAULT_NATIVE_HARNESS_ROUTING_SETTINGS,
    updatedAt: GATEWAY.updatedAt,
  }),
} as unknown as NativeHarnessClient;

function renderPage(
  input: {
    readonly control?: OctantHarnessControl;
    readonly instances?: ReadonlyArray<ProviderInstance>;
    readonly status?: ProviderController["status"];
    readonly focusedSetting?: string;
    readonly instructionsClient?: OctantInstructionsClient;
    readonly blockedToolsClient?: BlockedToolsClient | null;
    readonly routingClient?: NativeHarnessClient;
  } = {},
) {
  const providers = harnessProviders({
    ...(input.instances === undefined ? {} : { instances: input.instances }),
    ...(input.status === undefined ? {} : { status: input.status }),
  });
  const onEndpointOpenChange = vi.fn();
  const draw = (focusedSetting?: string) => (
    <SettingsLinkedSetting.Provider value={focusedSetting as SettingsSettingId | undefined}>
      <OctantHarnessSettings
        blockedToolsClient={
          input.blockedToolsClient === null
            ? undefined
            : (input.blockedToolsClient ?? blockedTools().client)
        }
        endpoints={providerSettingsViewProps(providers.controller, null)}
        focusedSetting={focusedSetting as SettingsSettingId | undefined}
        harness={input.control ?? harnessControl().control}
        instructionsClient={input.instructionsClient ?? instructions().client}
        onEndpointOpenChange={onEndpointOpenChange}
        providerController={providers.controller}
        routingClient={input.routingClient ?? routingClient}
      />
    </SettingsLinkedSetting.Provider>
  );
  const view = render(draw(input.focusedSetting));
  return {
    ...providers,
    onEndpointOpenChange,
    focus: (setting: string) => view.rerender(draw(setting)),
  };
}

const headings = () =>
  screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent);
/** A part of the page, once what it reads from the computer is there. */
const part = async (title: string) => {
  const region = screen.getByRole("region", { name: title });
  await waitFor(() => expect(region).not.toHaveTextContent(/Reading the/));
  return within(region);
};

describe("Models › Octant Harness", () => {
  it("has its parts in the order a person sets them up, under its own switch", async () => {
    renderPage();
    await part("Tools");

    expect(headings().filter((title) => PARTS.includes(title ?? ""))).toEqual(PARTS);
    const own = screen.getByRole("switch", { name: "Use Octant Harness" });
    expect(own).toBeChecked();
    expect(
      own.compareDocumentPosition(screen.getByRole("region", { name: "Endpoints" })) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);
  });

  it("turns off by its own switch", async () => {
    const user = userEvent.setup();
    const { control, onChange } = harnessControl();
    renderPage({ control });
    await user.click(screen.getByRole("switch", { name: "Use Octant Harness" }));
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ enabled: false });
  });

  it("keeps its endpoints and settings at hand while it is off", async () => {
    renderPage({ control: harnessControl(false).control });
    await part("Tools");
    expect(screen.getByRole("switch", { name: "Use Octant Harness" })).not.toBeChecked();
    expect(screen.getByText("Off: no thread or agent runs on it.")).toBeVisible();
    expect(screen.getByRole("list", { name: "Gateway models" })).toBeVisible();
    expect(
      screen.getByRole("spinbutton", { name: "Wait for a silent model, in seconds" }),
    ).toBeEnabled();
  });

  it("leaves out what an older computer does not keep", async () => {
    const user = userEvent.setup();
    renderPage({ control: OLDER_HARNESS });
    await part("Advisor");

    expect(headings().filter((title) => PARTS.includes(title ?? ""))).toEqual([
      "Endpoints",
      "Models",
      "Advisor",
    ]);
    expect(screen.queryByRole("switch", { name: "Use Octant Harness" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Big model" }));
    expect(
      await screen.findByRole("textbox", { name: "Context window for Big model" }),
    ).toBeVisible();
    expect(screen.queryByRole("group", { name: "Price for Big model" })).toBeNull();
  });

  it("gives an endpoint's own page the whole place, and comes back to the rest", async () => {
    const user = userEvent.setup();
    const { onEndpointOpenChange } = renderPage();
    await part("Tools");

    await user.click(screen.getByRole("link", { name: /^Gateway,/ }));
    await waitFor(() => expect(onEndpointOpenChange).toHaveBeenLastCalledWith("Gateway"));
    for (const title of ["Advisor", "Instructions", "Tools", "Limits"]) {
      expect(screen.queryByRole("region", { name: title })).toBeNull();
    }
    expect(screen.queryByRole("switch", { name: "Use Octant Harness" })).toBeNull();

    await user.click(screen.getByRole("button", { name: /Back|Octant Harness/ }));
    await waitFor(() => expect(onEndpointOpenChange).toHaveBeenLastCalledWith(undefined));
    expect(screen.getByRole("region", { name: "Limits" })).toBeVisible();
  });

  it("lists the models of the endpoints that are on", () => {
    renderPage({ instances: [{ ...GATEWAY, enabled: false }, LOCAL] });
    expect(screen.getByRole("list", { name: "Local models models" })).toBeVisible();
    expect(screen.queryByRole("list", { name: "Gateway models" })).toBeNull();
  });

  it.each([
    ["is read", { status: "loading" }, "Loading models"],
    ["cannot be reached", { status: "disconnected" }, "No models to show while disconnected."],
    ["has no endpoint", {}, "No models yet. They come with the endpoints you add."],
  ] as const)(
    "says why there is no model while the computer %s",
    async (_while, { ...facts }, sentence) => {
      renderPage({ instances: [], ...facts });
      const models = await part("Models");
      expect(models.getByText(sentence)).toBeInTheDocument();
      if (sentence !== "Loading models") expect(models.queryByText("Loading models")).toBeNull();
      expect(screen.queryByRole("searchbox", { name: "Search models" })).toBeNull();
    },
  );

  it("does not claim there are no endpoints while every one of them is off", async () => {
    renderPage({ instances: [{ ...GATEWAY, enabled: false }] });
    const models = await part("Models");
    expect(
      models.getByText("Every endpoint is off. Turn one on to list its models."),
    ).toBeVisible();
  });

  it("says the model picker offers them, or will once the harness is on", () => {
    renderPage();
    const models = screen.getByRole("region", { name: "Models" });
    expect(models).toHaveTextContent("What the model picker offers from your endpoints.");
    cleanup();
    renderPage({ control: harnessControl(false).control });
    expect(screen.getByRole("region", { name: "Models" })).toHaveTextContent(
      "What the model picker offers once Octant Harness is on.",
    );
  });

  it.each([
    ["octant-harness-enabled", "switch", "Use Octant Harness"],
    ["model-endpoints", "button", "Add endpoint"],
    ["harness-models", "searchbox", "Search models"],
    ["advisor", "button", "Advisor model"],
    ["harness-instructions", "textbox", "Instructions for Octant Harness"],
    ["harness-tools", "button", "Run commands"],
    ["harness-model-silence", "spinbutton", "Wait for a silent model, in seconds"],
  ] as const)("takes a link to %s to the first thing to use there", async (setting, role, name) => {
    const { focus } = renderPage();
    await part("Tools");
    await part("Instructions");
    await part("Advisor");
    focus(setting);
    await waitFor(() => expect(screen.getByRole(role, { name })).toHaveFocus());
  });

  it("says when the Advisor cannot be read, and reads it again when asked", async () => {
    const user = userEvent.setup();
    const routing = vi
      .fn(routingClient.routing)
      .mockRejectedValueOnce(new NativeHarnessClientFailure("Couldn't reach the computer.", 0));
    renderPage({ routingClient: { ...routingClient, routing } });
    const advisor = within(screen.getByRole("region", { name: "Advisor" }));
    expect(await advisor.findByRole("alert")).toHaveTextContent("Couldn't reach the computer.");

    await user.click(advisor.getByRole("button", { name: "Retry" }));
    expect(
      await within(screen.getByRole("region", { name: "Advisor" })).findByRole("button", {
        name: "Advisor model",
      }),
    ).toBeVisible();
    expect(routing).toHaveBeenCalledTimes(2);
  });
});

describe("what Octant Harness is told", () => {
  it("saves the person's text for it against the version that was read", async () => {
    const user = userEvent.setup();
    const { client, change } = instructions();
    renderPage({ instructionsClient: client });

    const field = await screen.findByRole("textbox", { name: "Instructions for Octant Harness" });
    await user.type(field, "Keep your answers short.");
    await user.click((await part("Instructions")).getByRole("button", { name: "Save" }));
    expect(change).toHaveBeenCalledExactlyOnceWith({
      kind: "change-harness-instructions",
      expectedVersion: 2,
      instructions: "Keep your answers short.",
    });
    expect(field).toHaveValue("Keep your answers short.");
  });

  it("keeps the draft when another window saved first, and says so", async () => {
    const user = userEvent.setup();
    const { client, readHarness } = instructions(instructionsView(), () => ({
      kind: "octant-instructions-refused",
      reason: "stale-version",
      message: "These instructions changed in another window.",
    }));
    renderPage({ instructionsClient: client });

    const field = await screen.findByRole("textbox", { name: "Instructions for Octant Harness" });
    await user.type(field, "Mine.");
    await user.click((await part("Instructions")).getByRole("button", { name: "Save" }));
    expect(await screen.findByText("These instructions changed in another window.")).toBeVisible();
    expect(readHarness).toHaveBeenCalledTimes(2);
    expect(field).toHaveValue("Mine.");
  });

  it("says when they cannot be read, reads them again when asked, and leaves the rest of the page", async () => {
    const user = userEvent.setup();
    const { client, readHarness } = instructions();
    readHarness.mockRejectedValueOnce(new Error("offline"));
    renderPage({ instructionsClient: client });
    expect(await screen.findByText("Couldn't read these instructions.")).toBeVisible();
    expect(screen.getByRole("region", { name: "Limits" })).toBeVisible();

    await user.click((await part("Instructions")).getByRole("button", { name: "Retry" }));
    expect(
      await screen.findByRole("textbox", { name: "Instructions for Octant Harness" }),
    ).toBeVisible();
    expect(screen.queryByText("Couldn't read these instructions.")).toBeNull();
  });
});

describe("what Octant Harness may use", () => {
  const toggle = (name: string) => screen.findByRole("switch", { name });
  const row = (name: string) => screen.getByRole("group", { name: `${name} setting` });

  it("starts with everything on and says what has no switch", async () => {
    renderPage();
    const tools = await part("Tools");
    const switches = tools.getAllByRole("switch");
    expect(switches).toHaveLength(11);
    for (const entry of switches) expect(entry).toBeChecked();
    expect(tools.getByText(/It needs to read and search files/)).toBeVisible();
  });

  it("turns off a choice's tools one after the other, each against the version the last one left", async () => {
    const user = userEvent.setup();
    const { client, change } = blockedTools(blockedFor([], 4));
    renderPage({ blockedToolsClient: client });

    await user.click(await toggle("Change files"));
    await waitFor(async () => expect(await toggle("Change files")).not.toBeChecked());
    expect(change.mock.calls.map(([command]) => command)).toEqual([
      {
        kind: "set-provider-tool-blocked",
        provider: "octant-harness",
        tool: "edit",
        blocked: true,
        expectedVersion: 4,
      },
      {
        kind: "set-provider-tool-blocked",
        provider: "octant-harness",
        tool: "write",
        blocked: true,
        expectedVersion: 5,
      },
    ]);
  });

  it("takes what runs commands along with them, and gives it back", async () => {
    const user = userEvent.setup();
    const { client } = blockedTools();
    renderPage({ blockedToolsClient: client });

    await user.click(await toggle("Run commands"));
    await waitFor(async () => expect(await toggle("Diagnostics")).not.toBeChecked());
    expect(await toggle("Diagnostics")).toHaveAttribute("aria-disabled", "true");
    expect(row("Diagnostics")).toHaveTextContent("Off with Run commands");
    // A goal is still read and written down; only its checks run commands.
    expect(await toggle("Goal")).toBeChecked();
    expect(await toggle("Goal")).not.toHaveAttribute("aria-disabled", "true");
    expect(row("Goal")).toHaveTextContent("Checks are off with Run commands");

    await user.click(await toggle("Run commands"));
    await waitFor(async () => expect(await toggle("Diagnostics")).toBeChecked());
    expect(row("Goal")).not.toHaveTextContent("Checks are off");
  });

  it("names what was blocked by hand, and turns on only that", async () => {
    const user = userEvent.setup();
    const { client, change } = blockedTools(
      blockedFor(["write", "read"], 7, [{ provider: "claude", tool: "Bash" }]),
    );
    renderPage({ blockedToolsClient: client });

    expect(await toggle("Change files")).not.toBeChecked();
    expect(row("Change files")).toHaveTextContent("Partly off: write is blocked");
    expect(
      (await part("Tools")).getByText(/You blocked read under Permissions › Blocked tools\./),
    ).toBeVisible();
    // Another provider's tools say nothing about this one's.
    expect(await toggle("Run commands")).toBeChecked();

    await user.click(await toggle("Change files"));
    await waitFor(async () => expect(await toggle("Change files")).toBeChecked());
    expect(change).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ tool: "write", blocked: false, expectedVersion: 7 }),
    );
  });

  it("reads the tools again when another window changed them first, and says why nothing moved", async () => {
    const user = userEvent.setup();
    const { client, elsewhere } = blockedTools();
    renderPage({ blockedToolsClient: client });
    await toggle("Skills");
    elsewhere(blockedFor(["web-search"], 1));

    await user.click(await toggle("Skills"));
    expect(await screen.findByText("The blocked tools changed in another window.")).toBeVisible();
    expect(await toggle("Search the web")).not.toBeChecked();
    expect(await toggle("Skills")).toBeChecked();
  });

  it("says where the tools are changed when that isn't here", async () => {
    renderPage({ blockedToolsClient: null });
    expect((await part("Tools")).getByText("Change these on the computer itself.")).toBeVisible();
  });

  it("says when the tools cannot be read, and reads them again when asked", async () => {
    const user = userEvent.setup();
    const { client } = blockedTools();
    client.settings.mockRejectedValueOnce(new Error("offline"));
    renderPage({ blockedToolsClient: client });
    expect(await screen.findByText("Couldn't read the tools.")).toBeVisible();

    await user.click((await part("Tools")).getByRole("button", { name: "Retry" }));
    expect(await toggle("Run commands")).toBeChecked();
    expect(screen.queryByText("Couldn't read the tools.")).toBeNull();
  });
});

describe("how long Octant Harness waits and how much it reads", () => {
  it.each([
    ["Wait for a silent model, in seconds", "300", { modelSilenceSeconds: 300 }],
    ["Tries when a service is busy", "3", { requestTries: 3 }],
    ["Time for a command, in seconds", "240", { commandSeconds: 240 }],
    ["Command output the model reads, in kilobytes", "16", { commandOutputKilobytes: 16 }],
  ])("saves %s as the number it is left with, and nothing else", async (label, typed, changed) => {
    const user = userEvent.setup();
    const { control, onChange } = harnessControl();
    renderPage({ control });
    const field = screen.getByRole("spinbutton", { name: label });
    await user.clear(field);
    await user.type(field, typed);
    // 30 on the way to 300 would already count for the next request.
    expect(onChange).not.toHaveBeenCalled();
    await user.keyboard("{Enter}");
    expect(onChange).toHaveBeenCalledExactlyOnceWith(changed);
  });

  it("saves nothing for a limit that was only passed through", async () => {
    const user = userEvent.setup();
    const { control, onChange } = harnessControl();
    renderPage({ control });
    await user.click(screen.getByRole("spinbutton", { name: "Tries when a service is busy" }));
    await user.tab();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("stays open to the next change while the computer takes one", () => {
    renderPage({ control: harnessControl(true, { busy: true }).control });
    for (const field of [
      screen.getByRole("switch", { name: "Use Octant Harness" }),
      screen.getByRole("spinbutton", { name: "Tries when a service is busy" }),
    ]) {
      expect(field).toBeEnabled();
      expect(field).not.toHaveAttribute("aria-disabled", "true");
      expect(field.closest("[inert]")).toBeNull();
    }
  });
});
