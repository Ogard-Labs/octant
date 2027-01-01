import type { StableHostId } from "@octant/contracts/remote-access";
import { useMemo, useRef } from "react";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogHeader } from "../ui/base/OctantDialogParts";
import { TodoQuickAdd } from "./TodoQuickAdd";
import { holdUnsentTodo } from "./todoUnsentStorage";
import { todoProjectChoices, type TodoProjectSource } from "./todoListModel";
import type { TodoList } from "./useTodoList";

export { useNewTodoShortcut } from "./useNewTodoShortcut";

/**
 * New to-do over whatever page is in front: the same quick add line as the
 * Notebook page, closed once the to-do is on the list.
 */
export function TodoQuickAddDialog(props: {
  readonly open: boolean;
  readonly list: TodoList;
  readonly projects: ReadonlyArray<TodoProjectSource>;
  readonly onClose: () => void;
  /** This host's own id, which names its Projects. */
  readonly thisHostId?: StableHostId;
  /** When the list host cannot be reached, hold the draft locally like the Notebook page does. */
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
      labelledBy="todo-quick-add-dialog-title"
      onClose={props.onClose}
      open={props.open}
    >
      {/* A titled dialog like every other: the bare field read as a stray
          search box over the page. */}
      <OctantDialogHeader title="New to-do" titleId="todo-quick-add-dialog-title" />
      {/* The title names the one field; a "To-do" label under "New to-do"
          only said it twice. The field keeps its name for assistive tech. */}
      <TodoQuickAdd
        inputRef={input}
        onAdded={props.onClose}
        onCancel={props.onClose}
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
