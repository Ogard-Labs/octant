import {
  decodeProviderInstance,
  decodeProviderInstanceId,
  decodeProviderModelId,
  type ProviderInstance,
  type ProviderModel,
  type ProviderObservedState,
  type ThreadHelperModel,
} from "@octant/contracts";
import { buildModelPickerGroups } from "@octant/domain";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState, type ComponentProps } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { requestThreadControl } from "../composer/threadControlNavigation";
import { AgentsModelSettingsContext, type AgentsModelSettings } from "./agentsModelSettings";
import { ComposerModelPicker } from "./ComposerModelPicker";

const providerA = decodeProviderInstanceId("80000000-0000-4000-8000-0000000000a1");
const providerB = decodeProviderInstanceId("80000000-0000-4000-8000-0000000000a2");
const modelOne = decodeProviderModelId("model-one");
const modelTwo = decodeProviderModelId("model-two");
const modelThree = decodeProviderModelId("model-three");

const switchOn: AgentsModelSettings = {
  perThread: true,
  settings: "thread-model",
  rolesSetUp: true,
  builderSetUp: true,
};

/** A picker over a thread's choice, held as the thread's record would hold it. */
function Picker(props: {
  readonly settings: AgentsModelSettings | undefined;
  readonly initial?: ThreadHelperModel;
  /** Absent leaves the row out, as a coordinator's or a worker's picker does. */
  readonly offered?: boolean;
  readonly onChange?: (choice: ThreadHelperModel | undefined) => void;
  readonly picker?: Partial<ComponentProps<typeof ComposerModelPicker>>;
}) {
  const [choice, setChoice] = useState(props.initial);
  return (
    <AgentsModelSettingsContext value={props.settings}>
      <ComposerModelPicker
        agentsChoice={
          props.offered === false
            ? undefined
            : {
                choice,
                onChange: (next) => {
                  props.onChange?.(next);
                  setChoice(next);
                },
              }
        }
        groups={groups()}
        onSelect={vi.fn()}
        selectedModelId={modelOne}
        selectedProviderInstanceId={providerA}
        {...props.picker}
      />
    </AgentsModelSettingsContext>
  );
}

const openPicker = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(screen.getByRole("button", { name: "Provider and model" }));
  await screen.findByRole("listbox", { name: "Models" });
};
const agentsRow = () => screen.getByRole("button", { name: /^Agents: / });
/** The picker while its list chooses the agents' model: the popup takes that title. */
const agentsList = () => screen.queryByRole("dialog", { name: "Agents' model" });
const findAgentsList = () => screen.findByRole("dialog", { name: "Agents' model" });

/** Enter chooses the row that has the focus, which follows each key a frame later. */
async function chooseLast(user: ReturnType<typeof userEvent.setup>) {
  const items = await screen.findAllByRole("menuitemradio");
  await waitFor(() => expect(items).toContain(document.activeElement));
  await user.keyboard("{End}");
  await waitFor(() => expect(items.at(-1)).toHaveFocus());
  await user.keyboard("{Enter}");
}

/** The open menu's choices, each with the line under it. */
async function expectChoices(expected: ReadonlyArray<readonly [name: string, line: string]>) {
  const items = await screen.findAllByRole("menuitemradio");
  expect(items).toHaveLength(expected.length);
  expected.forEach(([name, line], index) => {
    expect(items[index]).toHaveAccessibleName(name);
    expect(items[index]).toHaveAccessibleDescription(line);
  });
}

describe("the Agents row of a thread's model picker", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("shows only with the switch on, and only on a thread that offers it", async () => {
    const user = userEvent.setup();
    const off = render(<Picker settings={{ ...switchOn, perThread: false }} />);
    await openPicker(user);
    expect(screen.queryByRole("button", { name: /^Agents: / })).toBeNull();
    expect(screen.queryByRole("group", { name: "Model settings" })).toBeNull();
    off.unmount();

    // A window that could not read model roles offers no row.
    const unread = render(<Picker settings={undefined} />);
    await openPicker(user);
    expect(screen.queryByRole("button", { name: /^Agents: / })).toBeNull();
    unread.unmount();

    // A coordinator's and a worker's picker pass no choice, whatever Settings says.
    const coordinator = render(<Picker offered={false} settings={switchOn} />);
    await openPicker(user);
    expect(screen.queryByRole("button", { name: /^Agents: / })).toBeNull();
    expect(screen.queryByRole("group", { name: "Model settings" })).toBeNull();
    coordinator.unmount();

    render(<Picker settings={switchOn} />);
    await openPicker(user);
    expect(agentsRow()).toBeVisible();
  });

  it("is the settings' one row beside a model with none of its own", async () => {
    const user = userEvent.setup();
    render(<Picker settings={switchOn} />);
    await openPicker(user);
    const settings = screen.getByRole("group", { name: "Model settings" });
    expect(within(settings).getAllByRole("button")).toEqual([agentsRow()]);
    expect(agentsRow()).toHaveTextContent("AgentsUse Settings (the thread's model)");
  });

  it("ends the model's own settings, and leaves the composer's button reading the model and its level", async () => {
    const user = userEvent.setup();
    render(
      <Picker
        initial={{ kind: "model-roles" }}
        picker={{
          modelOptions: [
            { id: "effort", displayName: "Effort", values: ["low", "high"], value: "high" },
            { id: "verbosity", displayName: "Verbosity", values: ["low", "high"], value: "low" },
          ],
          onModelOptionChange: vi.fn(),
        }}
        settings={switchOn}
      />,
    );
    const readsModelAndLevel = () => {
      const model = screen.getByRole("button", { name: "Provider and model" });
      expect(model.textContent).toBe("Model One High");
    };
    readsModelAndLevel();
    await openPicker(user);
    const settings = screen.getByRole("group", { name: "Model settings" });
    const precedes = (earlier: HTMLElement) =>
      (agentsRow().compareDocumentPosition(earlier) & Node.DOCUMENT_POSITION_PRECEDING) !== 0;
    expect(precedes(within(settings).getByRole("group", { name: "Effort" }))).toBe(true);
    expect(precedes(within(settings).getByRole("button", { name: "Verbosity: Low" }))).toBe(true);
    readsModelAndLevel();
  });

  it("names Use Settings with what Settings says now, and offers Model roles only once roles are set up", async () => {
    const user = userEvent.setup();
    const withRoles = render(<Picker settings={{ ...switchOn, settings: "model-roles" }} />);
    await openPicker(user);
    expect(agentsRow()).toHaveAccessibleName("Agents: Use Settings (model roles)");
    await user.click(agentsRow());
    // One line each: the first two can run the agents on the same model today.
    await expectChoices([
      ["Use Settings (model roles)", "Changes when you change the choice in Settings."],
      ["The thread's model", "Stays this way, whatever Settings says."],
      ["Model roles", "Picks the model for each kind of work."],
      ["Choose a model…", "Runs every agent on one model you pick."],
    ]);
    await user.keyboard("{Escape}");
    withRoles.unmount();

    const noRoles = render(<Picker settings={{ ...switchOn, rolesSetUp: false }} />);
    await openPicker(user);
    await user.click(agentsRow());
    await expectChoices([
      ["Use Settings (the thread's model)", "Changes when you change the choice in Settings."],
      ["The thread's model", "Stays this way, whatever Settings says."],
      ["Choose a model…", "Runs every agent on one model you pick."],
    ]);
    await user.keyboard("{Escape}");
    noRoles.unmount();

    // A thread that already chose model roles still names its choice.
    render(
      <Picker initial={{ kind: "model-roles" }} settings={{ ...switchOn, rolesSetUp: false }} />,
    );
    await openPicker(user);
    expect(agentsRow()).toHaveAccessibleName("Agents: Model roles");
    await user.click(agentsRow());
    expect(await screen.findByRole("menuitemradio", { name: "Model roles" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
  });

  it("saves each choice from the row's menu and names it on the row", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Picker onChange={onChange} settings={switchOn} />);
    await openPicker(user);

    await user.click(agentsRow());
    await user.click(await screen.findByRole("menuitemradio", { name: "Model roles" }));
    expect(onChange).toHaveBeenLastCalledWith({ kind: "model-roles" });
    await waitFor(() => expect(agentsRow()).toHaveAccessibleName("Agents: Model roles"));

    await user.click(agentsRow());
    await user.click(await screen.findByRole("menuitemradio", { name: "The thread's model" }));
    expect(onChange).toHaveBeenLastCalledWith({ kind: "thread-model" });
    await waitFor(() => expect(agentsRow()).toHaveAccessibleName("Agents: The thread's model"));

    await user.click(agentsRow());
    await user.click(
      await screen.findByRole("menuitemradio", { name: "Use Settings (the thread's model)" }),
    );
    expect(onChange).toHaveBeenLastCalledWith(undefined);
    await waitFor(() =>
      expect(agentsRow()).toHaveAccessibleName("Agents: Use Settings (the thread's model)"),
    );
    expect(onChange).toHaveBeenCalledTimes(3);
    // The picker stays open on the thread's own list throughout.
    expect(screen.getByRole("listbox", { name: "Models" })).toBeVisible();
  });

  it("opens the list titled Agents' model from Choose a model…, saves the chosen model and then its level beside it, and returns to the settings", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const onSelect = vi.fn();
    render(<Picker onChange={onChange} picker={{ onSelect }} settings={switchOn} />);
    await openPicker(user);

    await user.click(agentsRow());
    await user.click(await screen.findByRole("menuitemradio", { name: "Choose a model…" }));
    // Opening the list saves nothing yet.
    expect(onChange).not.toHaveBeenCalled();
    expect(await findAgentsList()).toBeVisible();
    // The title is drawn beside Back, once for the eye.
    expect(document.querySelectorAll(".composer-model-picker__agents-title")).toHaveLength(1);
    expect(document.querySelector(".composer-model-picker__agents-title")).toHaveTextContent(
      "Agents' model",
    );
    expect(screen.getByRole("button", { name: "Back" })).toBeVisible();
    expect(screen.queryByRole("button", { name: /^Agents: / })).toBeNull();
    // The thread's own model is not marked as the agents'.
    expect(screen.getByRole("option", { name: "Model One" })).toHaveAttribute(
      "aria-selected",
      "false",
    );

    await user.click(screen.getByRole("option", { name: "Model Two" }));
    expect(onChange).toHaveBeenLastCalledWith({
      kind: "model",
      providerInstanceId: providerA,
      modelId: modelTwo,
    });
    // Choosing the agents' model never changes the thread's own.
    expect(onSelect).not.toHaveBeenCalled();
    // The list stays: the chosen model's levels stand beside it.
    expect(agentsList()).toBeVisible();
    await waitFor(() =>
      expect(screen.getByRole("option", { name: "Model Two" })).toHaveAttribute(
        "aria-selected",
        "true",
      ),
    );
    const settings = screen.getByRole("group", { name: "Agents' model settings" });
    const levels = await within(settings).findByRole("group", { name: "Effort" });
    expect(within(levels).getByRole("button", { name: "Default" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await user.click(within(levels).getByRole("button", { name: "High" }));
    expect(onChange).toHaveBeenLastCalledWith({
      kind: "model",
      providerInstanceId: providerA,
      modelId: modelTwo,
      reasoning: "high",
    });
    await user.click(screen.getByRole("button", { name: "Back" }));
    await waitFor(() => expect(agentsRow()).toHaveAccessibleName("Agents: Model Two · High"));
    expect(agentsList()).toBeNull();
    expect(screen.queryByRole("button", { name: "Back" })).toBeNull();

    // A model with no levels is named alone.
    await user.click(agentsRow());
    await user.click(await screen.findByRole("menuitemradio", { name: "Choose a model…" }));
    await user.click(await screen.findByRole("option", { name: "Model One" }));
    await waitFor(() =>
      expect(screen.getByRole("group", { name: "Agents' model settings" })).toHaveTextContent(
        "No settings for this model.",
      ),
    );
    await user.click(screen.getByRole("button", { name: "Back" }));
    await waitFor(() => expect(agentsRow()).toHaveAccessibleName("Agents: Model One"));
    expect(onChange).toHaveBeenLastCalledWith({
      kind: "model",
      providerInstanceId: providerA,
      modelId: modelOne,
    });
  });

  it("shows the thread's own models when something else asks for its provider while the agents' list is open", async () => {
    const user = userEvent.setup();
    render(<Picker picker={{ threadId: "asked-thread" }} settings={switchOn} />);
    await openPicker(user);
    await user.click(agentsRow());
    await user.click(await screen.findByRole("menuitemradio", { name: "Choose a model…" }));
    expect(await findAgentsList()).toBeVisible();

    act(() => requestThreadControl("asked-thread", "provider"));
    expect(await screen.findByRole("dialog", { name: "Choose provider and model" })).toBeVisible();
    expect(agentsList()).toBeNull();
  });

  it("opens and leaves the Agents' model list by keyboard, returning focus to the row", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Picker onChange={onChange} settings={switchOn} />);
    await openPicker(user);

    agentsRow().focus();
    await user.keyboard("{Enter}");
    expect(await screen.findAllByRole("menuitemradio")).toHaveLength(4);
    await chooseLast(user);
    expect(await findAgentsList()).toBeVisible();
    // Focus lands in the search field, so typing filters the list.
    await waitFor(() =>
      expect(screen.getByRole("searchbox", { name: "Search models" })).toHaveFocus(),
    );

    // Escape leaves the list first and keeps the picker open.
    await user.keyboard("{Escape}");
    await waitFor(() => expect(agentsList()).toBeNull());
    expect(screen.getByRole("listbox", { name: "Models" })).toBeVisible();
    await waitFor(() => expect(agentsRow()).toHaveFocus());
    expect(onChange).not.toHaveBeenCalled();

    // Back by keyboard returns the same way. The list takes focus as it
    // opens, so Back is reached once focus has landed.
    await user.keyboard("{Enter}");
    await chooseLast(user);
    const back = await screen.findByRole("button", { name: "Back" });
    await waitFor(() =>
      expect(screen.getByRole("searchbox", { name: "Search models" })).toHaveFocus(),
    );
    back.focus();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(agentsList()).toBeNull());
    await waitFor(() => expect(agentsRow()).toHaveFocus());

    // The arrows walk the list and Enter chooses; Escape then returns to the row.
    await user.keyboard("{Enter}");
    await chooseLast(user);
    await waitFor(() =>
      expect(screen.getByRole("searchbox", { name: "Search models" })).toHaveFocus(),
    );
    await user.keyboard("{ArrowDown}{ArrowDown}{Enter}");
    expect(onChange).toHaveBeenLastCalledWith({
      kind: "model",
      providerInstanceId: providerA,
      modelId: modelTwo,
    });
    expect(screen.getByRole("option", { name: "Model Two" })).toHaveFocus();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(agentsRow()).toHaveFocus());

    // With the list left, Escape closes the picker as before.
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("listbox", { name: "Models" })).toBeNull());
  });

  it("starts on the thread's own models again when the picker is opened after being closed in the list", async () => {
    const user = userEvent.setup();
    render(<Picker settings={switchOn} />);
    await openPicker(user);
    await user.click(agentsRow());
    await user.click(await screen.findByRole("menuitemradio", { name: "Choose a model…" }));
    expect(await findAgentsList()).toBeVisible();
    await user.keyboard("{Escape}{Escape}");
    await waitFor(() => expect(screen.queryByRole("listbox", { name: "Models" })).toBeNull());
    await openPicker(user);
    expect(agentsList()).toBeNull();
    expect(agentsRow()).toBeVisible();
  });

  it("names a picked model the list no longer holds by its id", async () => {
    const user = userEvent.setup();
    render(
      <Picker
        initial={{
          kind: "model",
          providerInstanceId: providerB,
          modelId: decodeProviderModelId("gone-model"),
          reasoning: "high",
        }}
        settings={switchOn}
      />,
    );
    await openPicker(user);
    expect(agentsRow().textContent).toMatch(/gone.model · High$/i);
  });
});

function groups() {
  const instances = [
    instance("opencode", providerA, "Local OpenCode"),
    instance("claude", providerB, "Remote Claude"),
  ];
  const observedByInstance = new Map<
    ReturnType<typeof decodeProviderInstanceId>,
    ProviderObservedState
  >([
    [
      providerA,
      observation(providerA, [
        model(modelOne, "Model One"),
        {
          ...model(modelTwo, "Model Two"),
          options: [
            { id: "effort", displayName: "Effort", kind: "selection", values: ["low", "high"] },
          ],
        } as ProviderModel,
      ]),
    ],
    [providerB, observation(providerB, [model(modelThree, "Model Three")])],
  ]);
  return buildModelPickerGroups({ instances, observedByInstance, mode: "chat" });
}

function instance(
  driverKind: "opencode" | "claude",
  id: ReturnType<typeof decodeProviderInstanceId>,
  displayName: string,
): ProviderInstance {
  return decodeProviderInstance({
    id,
    displayName,
    driverKind,
    configuration:
      driverKind === "opencode"
        ? { kind: "opencode-cli", binaryPath: "/opt/homebrew/bin/opencode" }
        : {
            kind: "claude-agent-sdk",
            binaryPath: "/opt/homebrew/bin/claude",
            authentication: "subscription",
          },
    enabled: true,
    environmentPolicy: "inherit-host",
    version: 1 as never,
    createdAt: "2026-07-14T10:00:00.000Z" as never,
    updatedAt: "2026-07-14T10:00:00.000Z" as never,
  });
}

function model(id: ReturnType<typeof decodeProviderModelId>, displayName: string): ProviderModel {
  return {
    id,
    displayName,
    source: "discovered",
    verification: "verified",
    reasoning: "unavailable",
    inputModalities: ["text"],
    options: [],
  };
}

function observation(
  instanceId: ReturnType<typeof decodeProviderInstanceId>,
  models: ReadonlyArray<ProviderModel>,
): ProviderObservedState {
  return {
    instanceId,
    readiness: "ready",
    processState: "running",
    models,
    capabilities: {
      streaming: "supported",
      resume: "unavailable",
      interruption: "supported",
      approvals: "supported",
      userQuestions: "supported",
      reasoning: "unavailable",
      usage: "supported",
      toolActivity: "supported",
      fileChanges: "unavailable",
      diffs: "unavailable",
      taskProgress: "supported",
      nativeChildAgents: "unavailable",
      harnessAutoReview: "unsupported",
      nativeAttachments: "unavailable",
      nativeWebResearch: "unavailable",
      appManagedTools: "supported",
      citations: "unavailable",
    },
    observedAt: "2026-07-14T10:00:00.000Z" as never,
    lastSuccessfulProbeAt: "2026-07-14T10:00:00.000Z" as never,
  } as ProviderObservedState;
}
