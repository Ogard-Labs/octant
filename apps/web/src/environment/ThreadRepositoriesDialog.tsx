import {
  useCallback,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { CodeClientFailure, type CodeClient } from "@octant/client-runtime/code-client";
import {
  decodeCodeRelativePath,
  type CodeThread,
  type CodeThreadRepositoryCommand,
  type CodeThreadRepositoryResult,
} from "@octant/contracts/code";
import { decodeBindingReceiptId } from "@octant/contracts/projects";
import { filesCloseScope, registerFilesCloseEntry } from "../code/filesCloseGuard";
import type { OctantHostBridge } from "../shell/hostBridge";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantTextarea } from "../ui/base/OctantTextarea";
import "./thread-repositories.css";

export interface RepositoryControls extends Pick<
  CodeThread,
  "version" | "checkoutId" | "bindingRevisionId"
> {
  readonly client: Pick<CodeClient, "execute">;
  readonly bridge: Pick<OctantHostBridge, "selectProjectRoot">;
  readonly unavailable?: boolean;
  readonly hostId?: string;
}

type Selection = Extract<CodeThreadRepositoryResult, { kind: "thread-repositories" }>;
type Repository = Selection["repositories"][number];
type OpenFile = Extract<CodeThreadRepositoryResult, { kind: "thread-repository-file" }>;
type Changes = Extract<CodeThreadRepositoryResult, { kind: "thread-repository-diff" }>;
type Access = NonNullable<Repository["fileAccess"]>;
type Action = (signal: AbortSignal) => Promise<void>;

const accessChoices = [
  { id: "inspect", label: "Inspect" },
  { id: "read", label: "Read" },
  { id: "edit", label: "Edit" },
] as const;

function headLabel({ head }: Repository) {
  if (head === undefined) return "Checkout unavailable";
  if (head.kind === "none") return "No commits";
  return (head.kind === "branch" ? head.name : "Detached") + " · " + head.oid.slice(0, 8);
}

// Textareas expose LF even for a checkout with Windows line endings.
function restoreLineEndings(value: string, original: string) {
  if (!original.includes("\r")) return value;
  const endings = original.match(/\r\n?|\n/g) ?? [];
  let index = 0;
  return value.replaceAll("\n", () => endings[index++] ?? endings[0] ?? "\n");
}

/** These commands never add a Project folder or change the thread's execution scope. */
export default function ThreadRepositoriesDialog(
  props: RepositoryControls & {
    readonly threadId: CodeThread["id"];
    readonly plan: boolean;
    readonly onClose: () => void;
  },
) {
  const { client, threadId, version } = props;
  const title = useId();
  const description = useId();
  const request = useRef<AbortController | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [selection, setSelection] = useState<Selection>();
  const [diffs, setDiffs] = useState<ReadonlyMap<Repository["checkoutId"], Changes>>(new Map());
  const [editing, setEditing] = useState<OpenFile>();
  const [text, setText] = useState("");
  const dirty = editing !== undefined && text !== editing.text;
  const run = useCallback(
    async (action: Action) => {
      if (request.current !== undefined || props.unavailable) return;
      const controller = new AbortController();
      request.current = controller;
      setBusy(true);
      setProblem(undefined);
      try {
        await action(controller.signal);
      } catch (error) {
        if (!controller.signal.aborted) {
          setProblem(
            error instanceof CodeClientFailure
              ? error.message
              : "Could not verify this repository. Refresh and try again.",
          );
        }
      } finally {
        if (request.current === controller) {
          request.current = undefined;
          setBusy(false);
        }
      }
    },
    [props.unavailable],
  );

  const read = useCallback(
    async (signal: AbortSignal) => {
      const result = await client.execute(
        { kind: "read-code-thread-repositories", threadId, expectedVersion: version },
        signal,
      );
      if (signal.aborted) return;
      if (result.kind !== "thread-repositories" || result.threadId !== threadId) {
        throw new Error("Unexpected repository selection");
      }
      setSelection(result);
    },
    [client, threadId, version],
  );

  // A new turn changes the thread version. Only refresh on request after opening,
  // so a background update cannot erase an unsaved file.
  const loadSelection = useEffectEvent(() => {
    if (selection === undefined) void run(read);
  });
  useEffect(() => {
    if (props.unavailable) {
      setBusy(false);
      return;
    }
    loadSelection();
    return () => {
      request.current?.abort();
      request.current = undefined;
    };
  }, [props.unavailable]);

  function refresh() {
    setSelection(undefined);
    setDiffs(new Map());
    setEditing(undefined);
    void run(read);
  }

  async function change(command: CodeThreadRepositoryCommand, signal: AbortSignal) {
    const result = await client.execute(command, signal);
    if (signal.aborted) return;
    if (result.kind !== "thread-repositories-updated" || result.threadId !== threadId) {
      throw new Error("Unexpected repository update");
    }
    setSelection(undefined);
    setDiffs(new Map());
    setEditing(undefined);
    await read(signal);
  }

  function close() {
    if (dirty) setProblem("Save your changes or discard the edit before closing.");
    else {
      request.current?.abort();
      props.onClose();
    }
  }

  const scope = { threadId, expectedVersion: version };
  const selectionVersion = selection?.selectionVersion;
  const locked = dirty || busy || props.unavailable === true;

  async function saveFile(): Promise<boolean> {
    if (!dirty || props.plan || !editing || !selection || props.unavailable || selection.stopping)
      return false;
    const { checkoutId, relativePath, metadata } = editing;
    let saved = false;
    await run(async (signal) => {
      const result = await client.execute(
        {
          ...scope,
          kind: "save-code-thread-repository-file",
          checkoutId,
          expectedSelectionVersion: editing.selectionVersion,
          relativePath,
          expectedIdentity: metadata.identity,
          expectedDigest: metadata.digest,
          text,
        },
        signal,
      );
      if (signal.aborted) return;
      if (
        result.kind !== "thread-repository-file-saved" ||
        result.threadId !== threadId ||
        result.selectionVersion !== editing.selectionVersion ||
        result.checkoutId !== checkoutId ||
        result.relativePath !== relativePath
      )
        throw new Error("Unexpected repository save");
      if (result.result.status !== "completed") {
        setProblem(
          result.result.status === "conflict"
            ? "The file changed. Copy your edits and reopen it before saving."
            : "Save unconfirmed. Copy your edits and reopen the file to check.",
        );
        return;
      }
      saved = true;
      setDiffs((all) => withoutDiff(all, checkoutId));
      setEditing({ ...editing, text, metadata: result.result.metadata });
    });
    return saved;
  }

  // The window and pane close prompts must see the same unsaved edit as the dialog.
  useLayoutEffect(() => {
    if (!dirty || !editing) return;
    let pending = true;
    const release = registerFilesCloseEntry({
      scope: filesCloseScope(props.hostId, threadId),
      key: JSON.stringify([threadId, editing.checkoutId, editing.relativePath]),
      name: editing.relativePath,
      isDirty: () => pending,
      save: async () => {
        const saved = await saveFile();
        if (saved) pending = false;
        return saved;
      },
      discard: () => {
        if (busy) return;
        pending = false;
        setText(editing.text);
      },
    });
    return () => {
      pending = false;
      release();
    };
  });

  return (
    <OctantDialog
      className="project-dialog thread-repositories"
      open
      label="Thread repositories"
      labelledBy={title}
      describedBy={description}
      onClose={close}
    >
      <div className="project-dialog__header">
        <h1 id={title}>Thread repositories</h1>
      </div>
      <p id={description}>
        Inspect the checkout, read files and diffs, or edit files yourself. Access stays in this
        thread and excludes the agent and terminal.
        {props.plan ? " Plan allows reading only." : ""}
      </p>
      {problem === undefined ? null : <OctantAlert tone="warning">{problem}</OctantAlert>}
      {props.unavailable ? (
        <OctantAlert tone="warning">
          Repository access is unavailable. Copy any unsaved edits before closing.
        </OctantAlert>
      ) : null}
      {selection?.stopping === true ? (
        <p role="status">Previous access is stopping. Refresh to check again.</p>
      ) : null}
      <div className="thread-repositories__list">
        {selection?.repositories.length === 0 ? <p>No repositories attached yet.</p> : null}
        {selection?.repositories.map((repository) => {
          const { checkoutId } = repository;
          const target = {
            ...scope,
            checkoutId,
            expectedSelectionVersion: selection.selectionVersion,
          };
          const current = editing?.checkoutId === checkoutId ? editing : undefined;
          return (
            <RepositorySection
              key={checkoutId}
              repository={repository}
              plan={props.plan}
              locked={locked}
              stopping={selection.stopping === true}
              onRemove={() =>
                void run((signal) =>
                  change({ ...target, kind: "remove-code-thread-repository" }, signal),
                )
              }
              onAccess={(fileAccess) =>
                void run((signal) =>
                  change(
                    { ...target, kind: "set-code-thread-repository-access", fileAccess },
                    signal,
                  ),
                )
              }
              changes={diffs.get(checkoutId)}
              onDiff={(which) =>
                void run(async (signal) => {
                  setDiffs((all) => withoutDiff(all, checkoutId));
                  const result = await client.execute(
                    { ...target, kind: "read-code-thread-repository-diff", scope: which },
                    signal,
                  );
                  if (signal.aborted) return;
                  if (
                    result.kind !== "thread-repository-diff" ||
                    result.threadId !== threadId ||
                    result.selectionVersion !== target.expectedSelectionVersion ||
                    result.checkoutId !== checkoutId ||
                    result.scope !== which
                  )
                    throw new Error("Unexpected checkout diff");
                  setDiffs((all) => new Map(all).set(checkoutId, result));
                })
              }
              onOpen={(path) =>
                void run(async (signal) => {
                  let relativePath;
                  try {
                    relativePath = decodeCodeRelativePath(path);
                  } catch {
                    setProblem("Enter a file path relative to this repository.");
                    return;
                  }
                  const result = await client.execute(
                    { ...target, kind: "open-code-thread-repository-file", relativePath },
                    signal,
                  );
                  if (signal.aborted) return;
                  if (
                    result.kind !== "thread-repository-file" ||
                    result.threadId !== threadId ||
                    result.selectionVersion !== target.expectedSelectionVersion ||
                    result.checkoutId !== checkoutId ||
                    result.relativePath !== relativePath
                  )
                    throw new Error("Unexpected repository file");
                  setDiffs((all) => withoutDiff(all, checkoutId));
                  setEditing(result);
                  setText(result.text);
                })
              }
            >
              {current === undefined ? null : (
                <>
                  <label>
                    {current.relativePath}
                    <OctantTextarea
                      spellCheck={false}
                      rows={9}
                      readOnly={
                        busy || props.unavailable || props.plan || repository.fileAccess !== "edit"
                      }
                      value={text}
                      onChange={(event) =>
                        setText(restoreLineEndings(event.currentTarget.value, current.text))
                      }
                    />
                  </label>
                  <div className="thread-repositories__actions">
                    <OctantButton
                      type="button"
                      variant="ghost"
                      disabled={busy}
                      onClick={() => {
                        setEditing(undefined);
                        setProblem(undefined);
                      }}
                    >
                      {dirty ? "Discard edit" : "Close file"}
                    </OctantButton>
                    {props.plan || repository.fileAccess !== "edit" ? null : (
                      <OctantButton
                        type="button"
                        variant="solid"
                        disabled={!dirty || busy || props.unavailable}
                        onClick={() => void saveFile()}
                      >
                        Save file
                      </OctantButton>
                    )}
                  </div>
                </>
              )}
            </RepositorySection>
          );
        })}
      </div>
      <div className="project-dialog__actions">
        <OctantButton type="button" variant="ghost" disabled={locked} onClick={refresh}>
          Refresh
        </OctantButton>
        <OctantButton type="button" variant="outline" onClick={close}>
          Close
        </OctantButton>
        <OctantButton
          type="button"
          variant="solid"
          disabled={locked || selectionVersion === undefined || selection?.stopping === true}
          onClick={() =>
            void run(async (signal) => {
              if (selectionVersion === undefined) return;
              const picked = await props.bridge.selectProjectRoot("code");
              if (signal.aborted || picked.kind === "cancelled") return;
              await change(
                {
                  ...scope,
                  kind: "select-code-thread-repository",
                  expectedSelectionVersion: selectionVersion,
                  receiptId: decodeBindingReceiptId(picked.receiptId),
                },
                signal,
              );
            })
          }
        >
          Attach repository
        </OctantButton>
      </div>
    </OctantDialog>
  );
}

function withoutDiff(
  all: ReadonlyMap<Repository["checkoutId"], Changes>,
  id: Repository["checkoutId"],
) {
  const next = new Map(all);
  next.delete(id);
  return next;
}

function RepositorySection(props: {
  readonly repository: Repository;
  readonly locked: boolean;
  readonly plan: boolean;
  readonly stopping: boolean;
  readonly onAccess: (access: Access) => void;
  readonly onRemove: () => void;
  readonly changes: Changes | undefined;
  readonly onDiff: (which: Changes["scope"]) => void;
  readonly onOpen: (path: string) => void;
  readonly children: React.ReactNode;
}) {
  const [path, setPath] = useState("");
  const { repository, locked, changes } = props;
  const access = repository.fileAccess ?? "inspect";
  const available = !props.stopping && repository.head !== undefined;
  return (
    <section className="thread-repositories__section" aria-label={repository.canonicalRoot}>
      <div>
        <strong>{repository.canonicalRoot}</strong>
        <div title={repository.checkoutId}>{headLabel(repository)}</div>
      </div>
      <div className="thread-repositories__access">
        <OctantSelectField
          aria-label="File access"
          disabled={locked || props.stopping}
          options={accessChoices.map((option) => ({
            ...option,
            disabled:
              option.id !== access &&
              (option.id === "edit"
                ? props.plan || !available
                : option.id === "read" && !available && access === "inspect"),
          }))}
          value={access}
          onValueChange={(value) => {
            const choice = accessChoices.find((option) => option.id === value);
            if (choice !== undefined && choice.id !== access) props.onAccess(choice.id);
          }}
        />
        <OctantButton type="button" variant="ghost" disabled={locked} onClick={props.onRemove}>
          Remove
        </OctantButton>
      </div>
      {!available || access === "inspect" ? null : (
        <>
          <div className="thread-repositories__actions">
            {(["unstaged", "staged"] as const).map((which) => (
              <OctantButton
                key={which}
                type="button"
                variant="outline"
                disabled={locked}
                onClick={() => props.onDiff(which)}
              >
                {which === "staged" ? "Staged changes" : "Unstaged changes"}
              </OctantButton>
            ))}
          </div>
          {changes === undefined ? null : (
            <div>
              <p>
                {changes.paths.length} {changes.scope}{" "}
                {changes.paths.length === 1 ? "file" : "files"}
                {changes.diff.truncated ? " · Partial diff" : ""}
              </p>
              {changes.diff.text === "" ? null : <pre>{changes.diff.text}</pre>}
            </div>
          )}
          <form
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              if (!locked && path !== "") props.onOpen(path);
            }}
          >
            <label>
              File path
              <OctantInput
                placeholder="docs/notes.md"
                disabled={locked}
                value={path}
                onChange={(event) => setPath(event.currentTarget.value)}
              />
            </label>
            <OctantButton type="submit" variant="outline" disabled={locked || path === ""}>
              Open file
            </OctantButton>
          </form>
          {props.children}
        </>
      )}
    </section>
  );
}
