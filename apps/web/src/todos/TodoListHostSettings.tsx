import type { TodoListHostChoice } from "@octant/contracts/todos";
import { useContext, useState } from "react";
import { SettingRow, SettingsSection, SettingsState } from "../settings/primitives";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { TodoListHostSettingsContext } from "./todoListHostSettingsContext";

const THIS_HOST = "this-host";

const FACT =
  "One computer keeps your to-do list. Pair each window or phone directly with that computer to use the list.";

/** Settings › Data & storage › To-dos: which computer keeps the person's list. */
export function TodoListHostSettings(props: { readonly focusedSetting?: string | undefined }) {
  const value = useContext(TodoListHostSettingsContext);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  if (value === undefined || value.read.status !== "ready") {
    return (
      <SettingsSection description={FACT} title="To-dos">
        <SettingsState kind={value?.read.status === "failed" ? "error" : "loading"}>
          {value?.read.status === "failed" ? value.read.message : "Reading where the list is kept…"}
        </SettingsState>
      </SettingsSection>
    );
  }
  const { view } = value.read;
  const current = view.choice.kind === "this-host" ? THIS_HOST : String(view.choice.hostId);
  const computers = [...value.computers];
  // A computer chosen from another window may not be paired from this one; it
  // still shows, so the setting never reads as something it is not.
  const unpaired =
    view.choice.kind === "other-host" &&
    !computers.some((computer) => String(computer.hostId) === current)
      ? view.choice
      : undefined;
  if (unpaired !== undefined) {
    computers.push({ hostId: unpaired.hostId, name: unpaired.name });
  }
  const options = [
    { id: THIS_HOST, label: "This computer" },
    ...computers.map((computer) => ({ id: String(computer.hostId), label: computer.name })),
  ];
  const locked = !view.ownListEmpty && view.choice.kind === "this-host";
  return (
    <SettingsSection description={FACT} title="To-dos">
      <div className="setgroup">
        <SettingRow
          description={
            locked
              ? "This computer already keeps to-dos, so the list stays here. Moving it is not possible yet."
              : unpaired !== undefined
                ? `Pair directly with ${unpaired.name} in Computers & devices to use the saved list.`
                : computers.length === 0
                  ? "To keep the list on another computer, pair it in Computers & devices."
                  : "The list can move only while this computer has no to-dos."
          }
          focused={props.focusedSetting === "todo-list-host"}
          label="Keep the list on"
          scope="host"
          settingId="todo-list-host"
        >
          <OctantSelectField
            aria-label="Keep the list on"
            disabled={busy || locked}
            onValueChange={async (id) => {
              const computer = value.computers.find((entry) => String(entry.hostId) === id);
              if (id !== THIS_HOST && computer === undefined) return;
              const choice: TodoListHostChoice =
                computer === undefined
                  ? { kind: "this-host" }
                  : { kind: "other-host", hostId: computer.hostId, name: computer.name };
              setBusy(true);
              setProblem(await value.choose(choice));
              setBusy(false);
            }}
            options={options}
            value={current}
          />
        </SettingRow>
        {problem === undefined ? null : <SettingsState kind="error">{problem}</SettingsState>}
      </div>
    </SettingsSection>
  );
}
