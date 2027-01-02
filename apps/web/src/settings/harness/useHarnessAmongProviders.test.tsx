import type { ProviderInstance, ProviderObservedState } from "@octant/contracts";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { ProviderSettingsView } from "../../providers/ProviderSettingsView";
import { providerSettingsViewProps } from "../../providers/providerSettingsViewProps";
import type { ProviderController } from "../../providers/useProviderController";
import type { EndpointOpening } from "./AddProviderFlow";
import {
  CODEX,
  GATEWAY,
  GATEWAY_SEEN,
  harnessControl,
  harnessProviders,
  LOCAL,
  model,
  OLDER_HARNESS,
  seen,
} from "./harness.test-support";
import type { OctantHarnessControl } from "./harnessPage";
import { useHarnessAmongProviders } from "./useHarnessAmongProviders";

type User = ReturnType<typeof userEvent.setup>;

const CODEX_SEEN = seen(CODEX, [model("gpt-5.6", "GPT-5.6")]);

/** Providers & Models with the harness on it, as Settings puts the two together. */
function ProvidersPage(props: {
  readonly controller: ProviderController;
  readonly control: OctantHarnessControl;
  readonly onOpenHarness: (opening?: EndpointOpening) => void;
  readonly scan?: boolean;
}) {
  const [instances, setInstances] = useState(props.controller.instances);
  const providers = {
    ...providerSettingsViewProps({ ...props.controller, instances } as ProviderController, null),
    // The host lists what it was asked to add.
    onCreateOllama: async (...asked: Parameters<ProviderController["createOllama"]>) => {
      const created = await props.controller.createOllama(...asked);
      if (created) setInstances((current) => [...current, LOCAL]);
      return created;
    },
  };
  const { harness, onAddProvider, addDialog } = useHarnessAmongProviders({
    providers,
    probeFailures: new Map(),
    links: {},
    control: props.control,
    onOpenHarness: props.onOpenHarness,
  });
  return (
    <>
      <ProviderSettingsView
        {...providers}
        discovery={<p>Nothing else found.</p>}
        {...(harness === undefined ? {} : { harness })}
        onAddProvider={onAddProvider}
      />
      {addDialog}
    </>
  );
}

function renderProviders(
  input: {
    readonly enabled?: boolean;
    readonly control?: OctantHarnessControl;
    readonly instances?: ReadonlyArray<ProviderInstance>;
    readonly seenStates?: ReadonlyArray<ProviderObservedState>;
  } = {},
) {
  const providers = harnessProviders({
    instances: input.instances ?? [CODEX],
    seen: input.seenStates ?? [CODEX_SEEN],
  });
  const harness = harnessControl(input.enabled ?? false);
  const onOpenHarness = vi.fn();
  render(
    <ProvidersPage
      control={input.control ?? harness.control}
      controller={providers.controller}
      onOpenHarness={onOpenHarness}
    />,
  );
  return { ...providers, ...harness, onOpenHarness };
}

const row = () => screen.queryByRole("article", { name: "Octant Harness" });
const summary = () => screen.getByRole("status", { name: "Provider readiness summary" });

/** Opens Add provider and answers Octant Harness, up to where its models come from. */
async function chooseHarness(user: User) {
  await user.click(screen.getByRole("button", { name: "Add provider" }));
  const dialog = await screen.findByRole("dialog", { name: "Add provider" });
  await user.click(within(dialog).getByRole("radio", { name: /^Octant Harness/ }));
  await user.click(within(dialog).getByRole("button", { name: "Next" }));
  await within(dialog).findByText("Where do Octant Harness's models come from?");
  return dialog;
}

/** Adds the Ollama that runs on this computer, the one endpoint that needs no key. */
async function addOllama(user: User, dialog: HTMLElement) {
  await user.click(within(dialog).getByRole("radio", { name: /^Local \(Ollama\)/ }));
  await user.click(within(dialog).getByRole("button", { name: "Next" }));
  await user.click(await within(dialog).findByRole("button", { name: "Check and add" }));
}

describe("Octant Harness among the providers", () => {
  it("is not listed on a computer that neither uses it nor keeps an endpoint for it", () => {
    renderProviders();
    expect(row()).toBeNull();
    expect(summary()).toHaveTextContent("1 ready");
  });

  it("is one provider whatever it has for endpoints, named as experimental", () => {
    renderProviders({
      enabled: true,
      instances: [CODEX, GATEWAY, LOCAL],
      seenStates: [
        CODEX_SEEN,
        GATEWAY_SEEN,
        seen(LOCAL, [model("coder", "Coder")], { readiness: "unavailable" }),
      ],
    });
    expect(screen.getAllByRole("article").map((entry) => entry.getAttribute("aria-label"))).toEqual(
      ["Codex", "Octant Harness"],
    );
    expect(row()).toHaveTextContent("Experimental");
    expect(row()).toHaveTextContent("Ready");
    expect(row()).toHaveTextContent("2 endpoints, 1 needs you");
    expect(summary()).toHaveTextContent("2 ready");
  });

  it("stays on the list while it is off and keeps an endpoint, counted as off", async () => {
    const user = userEvent.setup();
    const { onChange, onOpenHarness } = renderProviders({
      instances: [CODEX, GATEWAY],
      seenStates: [CODEX_SEEN, GATEWAY_SEEN],
    });
    expect(row()).toHaveTextContent("Off");
    expect(row()).toHaveTextContent("1 endpoint");
    expect(row()).not.toHaveTextContent("needs you");
    expect(summary()).toHaveTextContent("1 ready · 1 off");

    await user.click(within(row()!).getByRole("button", { name: "Open Octant Harness settings" }));
    expect(onOpenHarness).toHaveBeenCalledExactlyOnceWith();
    await user.click(within(row()!).getByRole("switch", { name: "Enable Octant Harness" }));
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ enabled: true });
  });

  it("says what its endpoints say until the computer's settings are read", () => {
    renderProviders({
      control: harnessControl(true, { settings: undefined, opening: true }).control,
      instances: [GATEWAY],
      seenStates: [{ ...GATEWAY_SEEN, threadsOff: "octant-harness-off" }],
    });
    expect(row()).toHaveTextContent("Off");
    const toggle = within(row()!).getByRole("switch", { name: "Enable Octant Harness" });
    expect(toggle).not.toBeChecked();
    expect(toggle).toHaveAttribute("aria-disabled", "true");
    expect(screen.queryByText("Connect your first provider")).toBeNull();
  });

  it("does not call a page empty before it knows whether it is on", () => {
    renderProviders({
      control: harnessControl(true, { settings: undefined, opening: true }).control,
      instances: [],
      seenStates: [],
    });
    expect(screen.getByText("Reading settings…")).toBeInTheDocument();
    expect(screen.queryByText("Connect your first provider")).toBeNull();
    expect(screen.queryByText("None added yet.")).toBeNull();
  });

  it("says that it is off where only its endpoints could be read", () => {
    renderProviders({
      control: harnessControl(true, { settings: undefined }).control,
      instances: [GATEWAY],
      seenStates: [{ ...GATEWAY_SEEN, threadsOff: "octant-harness-off" }],
    });
    expect(row()).toHaveTextContent("Off");
    expect(within(row()!).queryByRole("switch")).toBeNull();
  });

  it("has no switch on a computer older than it, where it always runs", () => {
    renderProviders({
      control: OLDER_HARNESS,
      instances: [CODEX, GATEWAY],
      seenStates: [CODEX_SEEN, GATEWAY_SEEN],
    });
    expect(row()).toHaveTextContent("Ready");
    expect(within(row()!).queryByRole("switch")).toBeNull();
  });
});

describe("adding Octant Harness as a provider", () => {
  it("turns it on once the endpoint is there, and not before", async () => {
    const user = userEvent.setup();
    const { onChange, createOllama, probe } = renderProviders();
    const dialog = await chooseHarness(user);
    expect(within(dialog).getByText("Adding one turns Octant Harness on.")).toBeVisible();
    // The focus starts in the groups, past that line, so they say it too.
    for (const name of ["API providers", "Custom endpoint"]) {
      expect(within(dialog).getByRole("radiogroup", { name })).toHaveAccessibleDescription(
        "Adding one turns Octant Harness on.",
      );
    }
    expect(onChange).not.toHaveBeenCalled();

    await addOllama(user, dialog);
    await waitFor(() => expect(onChange).toHaveBeenCalledExactlyOnceWith({ enabled: true }));
    expect(createOllama).toHaveBeenCalledOnce();
    expect(probe).toHaveBeenCalledWith(LOCAL.id, { quiet: true });
  });

  it("isn't turned on for a service that only has voices", async () => {
    renderProviders();
    const dialog = await chooseHarness(userEvent.setup());
    expect(within(dialog).getByRole("radio", { name: /^Mistral/ })).toBeInTheDocument();
    expect(within(dialog).queryByRole("radio", { name: /^ElevenLabs/ })).toBeNull();
  });

  it("leaves it off when the endpoint could not be added", async () => {
    const user = userEvent.setup();
    const { onChange, createOllama } = renderProviders();
    createOllama.mockResolvedValue(false);
    await addOllama(user, await chooseHarness(user));
    expect(createOllama).toHaveBeenCalledOnce();
    await act(async () => undefined);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("comes back to the same answer, with the focus on it", async () => {
    const user = userEvent.setup();
    renderProviders();
    const dialog = await chooseHarness(user);
    expect(within(dialog).getByRole("button", { name: "Next" })).toHaveAccessibleDescription(
      "Choose where its models come from.",
    );
    await user.click(within(dialog).getByRole("button", { name: "Back" }));
    const answer = within(dialog).getByRole("radio", { name: /^Octant Harness/ });
    expect(answer).toBeChecked();
    await waitFor(() => expect(answer).toHaveFocus());
    // Another answer takes its place.
    await user.click(within(dialog).getByRole("radio", { name: /^Codex/ }));
    expect(answer).not.toBeChecked();
  });

  it("starts from its own row at the endpoints, and leaves the switch to the person", async () => {
    const user = userEvent.setup();
    const { onChange } = renderProviders({ enabled: true });
    expect(row()).toHaveTextContent("Needs an endpoint");
    expect(summary()).toHaveTextContent("1 ready · 1 needs setup");

    await user.click(within(row()!).getByRole("button", { name: "Add endpoint" }));
    const dialog = await screen.findByRole("dialog", { name: "Add endpoint" });
    expect(within(dialog).getByText("Where do Octant Harness's models come from?")).toBeVisible();
    expect(within(dialog).queryByText("Adding one turns Octant Harness on.")).toBeNull();
    // A service for dictation and read-aloud only is an endpoint too.
    expect(within(dialog).getByRole("radio", { name: /^ElevenLabs/ })).toBeInTheDocument();
    // There is no question before this one to go back to.
    expect(within(dialog).queryByRole("button", { name: "Back" })).toBeNull();

    await addOllama(user, dialog);
    // The dialog still stands over the list, on the endpoint's next step.
    await waitFor(() =>
      expect(
        screen.getByRole("article", { name: "Octant Harness", hidden: true }),
      ).toHaveTextContent("1 endpoint"),
    );
    expect(onChange).not.toHaveBeenCalled();
  });
});
