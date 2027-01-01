import "../styles/todos.css";
import {
  TODO_TITLE_MAX_CHARACTERS,
  decodeTodoCommand,
  decodeTodoId,
  type TodoCommand,
} from "@octant/contracts/todos";
import { ProjectMark } from "../projects/ProjectMark";
import { Hash, Plus, X } from "../ui/icons";
import { useId, useState, type RefObject } from "react";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialogFooter } from "../ui/base/OctantDialogParts";
import { OctantFieldError } from "../ui/base/OctantField";
import { OctantInput } from "../ui/base/OctantInput";
import type { TodoChangeOutcome } from "./useTodoList";
import {
  parseQuickAdd,
  projectKey,
  withoutQuickAddWord,
  type TodoProjectChoice,
} from "./todoListModel";

export interface TodoQuickAddProps {
  readonly projects: ReadonlyArray<TodoProjectChoice>;
  readonly onChange: (command: TodoCommand) => Promise<TodoChangeOutcome>;
  /** Called once a to-do was added, for a dialog that closes then. */
  readonly onAdded?: () => void;
  readonly inputRef?: RefObject<HTMLInputElement | null>;
  readonly autoFocus?: boolean;
  /**
   * In a dialog: Add moves to the footer after Cancel, the way out every
   * dialog shows. On the Notebook page it stays at the field's end.
   */
  readonly onCancel?: () => void;
  /** The field's visible label, in a dialog whose other forms label theirs. */
  readonly label?: string;
}

/**
 * One line that adds a to-do on top. `#word` adds a tag and `@name` picks a
 * Project; both show as chips before the to-do is added, and removing a chip
 * removes its word from the line.
 */
export function TodoQuickAdd(props: TodoQuickAddProps) {
  const [text, setText] = useState("");
  // A title the add line cannot take is the field's own error, under it; a
  // save the host refused is a notice about the list.
  const [problem, setProblem] = useState<{
    readonly kind: "field" | "save";
    readonly text: string;
  }>();
  const [busy, setBusy] = useState(false);
  const problemId = useId();
  const inputId = useId();
  // One id per draft, kept across failed sends: when the host saved the add
  // but its answer was lost, sending again names the same to-do and adds it
  // once. A new id is drawn only after a confirmed save.
  const [draftId, setDraftId] = useState(() => crypto.randomUUID());
  const draft = parseQuickAdd(text, props.projects);

  async function add() {
    if (busy || draft.title === "") return;
    if (draft.title.length > TODO_TITLE_MAX_CHARACTERS) {
      setProblem({
        kind: "field",
        text: `A to-do title is at most ${String(TODO_TITLE_MAX_CHARACTERS)} characters.`,
      });
      return;
    }
    let command: TodoCommand;
    try {
      command = decodeTodoCommand({
        kind: "add-todo",
        todoId: decodeTodoId(draftId),
        title: draft.title,
        tags: draft.tags,
        projects: draft.projects,
      });
    } catch {
      setProblem({ kind: "field", text: "That to-do cannot be added as written." });
      return;
    }
    setBusy(true);
    const outcome = await props.onChange(command);
    setBusy(false);
    if (outcome.status === "saved") {
      setText("");
      setDraftId(crypto.randomUUID());
      setProblem(undefined);
      props.onAdded?.();
      return;
    }
    setProblem({
      kind: "save",
      text: outcome.status === "refused" ? outcome.refusal.message : outcome.message,
    });
  }

  const chips = draft.tags.length + draft.projects.length;
  const reasonId = useId();
  const inDialog = props.onCancel !== undefined;
  const held = inDialog && !busy && draft.title === "";
  const submit = (
    <OctantButton
      className="todo-quick-add__submit"
      {...(held ? { "aria-describedby": reasonId } : {})}
      disabled={busy || draft.title === ""}
      onClick={() => void add()}
      type="button"
      {...(inDialog ? {} : { size: "sm", variant: "secondary" })}
    >
      Add
    </OctantButton>
  );
  const row = (
    <div className="todo-quick-add__row" data-on-page={inDialog ? undefined : "true"}>
      {inDialog ? null : <Plus aria-hidden="true" size={16} />}
      <OctantInput
        aria-describedby={problem === undefined ? undefined : problemId}
        aria-invalid={problem?.kind === "field" ? true : undefined}
        aria-label="New to-do"
        autoFocus={props.autoFocus === true}
        className="todo-quick-add__input"
        id={inputId}
        // Read-only, not disabled, while saving: disabling the field blurred it,
        // and the next to-do needed a click before it could be typed.
        readOnly={busy}
        onChange={(event) => {
          setText(event.target.value);
          setProblem(undefined);
        }}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
          event.preventDefault();
          void add();
        }}
        placeholder={inDialog ? "Add a to-do with #tag or @Project" : "Add a to-do"}
        unstyled={!inDialog}
        {...(props.inputRef === undefined ? {} : { ref: props.inputRef })}
        value={text}
      />
      {/* The two words the line understands, until there is something to add. */}
      {inDialog ? null : text === "" ? (
        <span aria-hidden="true" className="todo-quick-add__hints">
          <span># tag</span>
          <span>@ Project</span>
        </span>
      ) : (
        submit
      )}
    </div>
  );
  return (
    <div className="todo-quick-add">
      {props.label === undefined ? (
        row
      ) : (
        <div className="todo-quick-add__field">
          <label htmlFor={inputId}>{props.label}</label>
          {row}
        </div>
      )}
      {chips === 0 ? null : (
        <ul aria-label="Added with this to-do" className="todo-chips">
          {draft.projects.map((link) => (
            <li className="todo-chip" key={projectKey(link)}>
              <ProjectMark name={link.name} projectId={String(link.projectId)} />
              <span>{link.name}</span>
              <OctantButton
                aria-label={`Remove ${link.name}`}
                className="todo-chip__remove"
                onClick={() =>
                  setText(withoutQuickAddWord(text, { project: link }, props.projects))
                }
                type="button"
                variant="bare"
              >
                <X aria-hidden="true" size={12} />
              </OctantButton>
            </li>
          ))}
          {draft.tags.map((tag) => (
            <li className="todo-chip" key={`tag:${tag}`}>
              <Hash aria-hidden="true" size={16} />
              <span>{tag}</span>
              <OctantButton
                aria-label={`Remove tag ${tag}`}
                className="todo-chip__remove"
                onClick={() => setText(withoutQuickAddWord(text, { tag }, props.projects))}
                type="button"
                variant="bare"
              >
                <X aria-hidden="true" size={12} />
              </OctantButton>
            </li>
          ))}
        </ul>
      )}
      {problem?.kind === "field" ? (
        <OctantFieldError id={problemId}>{problem.text}</OctantFieldError>
      ) : problem?.kind === "save" ? (
        <OctantAlert className="todo-quick-add__problem" id={problemId} tone="warning">
          {problem.text}
        </OctantAlert>
      ) : null}
      {props.onCancel === undefined ? null : (
        <OctantDialogFooter
          reason={held ? "Type a to-do to add it." : undefined}
          reasonId={reasonId}
        >
          <OctantButton onClick={props.onCancel} type="button" variant="secondary">
            Cancel
          </OctantButton>
          {submit}
        </OctantDialogFooter>
      )}
    </div>
  );
}
