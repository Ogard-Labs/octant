import type { StableHostId } from "@octant/contracts/remote-access";
import { matchKeybinding } from "@octant/domain";
import { useEffect, useMemo, useRef } from "react";
import { useKeybindings } from "../keybindings/useKeybindings";
import { isApplePlatform } from "../platform";
import { OctantDialog } from "../ui/base/OctantDialog";
import { TodoQuickAdd } from "./TodoQuickAdd";
import { holdUnsentTodo } from "./TodosView";
import { todoProjectChoices, type TodoProjectSource } from "./todoListModel";
import type { TodoList } from "./useTodoList";

/**
 * New to-do over whatever page is in front: the same quick add line as the
 * To-dos page, closed once the to-do is on the list.
 */
export function TodoQuickAddDialog(props: {
  readonly open: boolean;
  readonly list: TodoList;
  readonly projects: ReadonlyArray<TodoProjectSource>;
  readonly onClose: () => void;
  /** This host's own id, which names its Projects. */
  readonly thisHostId?: StableHostId;
  /** When the list host cannot be reached, hold the draft locally like the To-dos page does. */
  readonly readOnly?: boolean;
  readonly listKey?: string;
}) {
  const hostId =
    props.thisHostId ??
    (props.list.read.status === "loading" ? undefined : props.list.read.view?.hostId);
  const choices = useMemo(
    () => todoProjectChoices(hostId, props.projects),
    [hostId, props.projects],
  );
  const input = useRef<HTMLInputElement>(null);
  const readOnly = props.readOnly === true;
  const draftsKey = props.listKey ?? "this-host";
  return (
    <OctantDialog
      className="todo-quick-add-dialog"
      initialFocus={input}
      label="New to-do"
      onClose={props.onClose}
      open={props.open}
    >
      <TodoQuickAdd
        inputRef={input}
        onAdded={props.onClose}
        onChange={async (command) => {
          if (!readOnly) return props.list.change(command);
          if (command.kind === "add-todo") {
            holdUnsentTodo(draftsKey, { command, title: command.title });
          }
          return { status: "saved" };
        }}
        projects={choices}
      />
    </OctantDialog>
  );
}

/**
 * Runs `onNew` on the new-to-do chord (Mod+Shift+L by default). It answers in
 * a text field too: the chord types nothing there.
 */
export function useNewTodoShortcut(onNew: () => void): void {
  const { keybindings } = useKeybindings();
  const latest = useRef(onNew);
  latest.current = onNew;
  useEffect(() => {
    function onKeyDown(event: globalThis.KeyboardEvent): void {
      if (matchKeybinding(keybindings, event, isApplePlatform()) !== "new-todo") return;
      event.preventDefault();
      latest.current();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [keybindings]);
}
