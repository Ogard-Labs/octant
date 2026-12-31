import { THREAD_ROUTE, THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  CheckoutThreadClientFailure,
  type CheckoutThreadClient,
} from "@octant/client-runtime/checkout-thread-client";
import type { ThreadId } from "@octant/contracts/thread-id";
import type { AggregateVersion } from "@octant/contracts/events";
import {
  decodeCodeRelativePath,
  type ThreadWithCheckout,
  type ThreadRepositoryCommand,
  type ThreadRepositoryResult,
} from "@octant/contracts/checkout-threads";
import { decodeBindingReceiptId } from "@octant/contracts/projects";
import { filesCloseScope, registerFilesCloseEntry } from "../checkout/filesCloseGuard";
import type { OctantHostBridge } from "../shell/hostBridge";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogFooter, OctantDialogHeader } from "../ui/base/OctantDialogParts";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantTextarea } from "../ui/base/OctantTextarea";
import "./thread-repositories.css";

export interface RepositoryControls extends Pick<
  ThreadWithCheckout,
  "version" | "checkoutId" | "bindingRevisionId"
> {
  readonly client: Pick<CheckoutThreadClient, "execute">;
  readonly bridge: Pick<OctantHostBridge, "selectProjectRoot">;
  readonly unavailable?: boolean;
  readonly hostId?: string;
}

type Selection = Extract<ThreadRepositoryResult, { kind: "thread-repositories" }>;
type Repository = Selection["repositories"][number];
type OpenFile = Extract<ThreadRepositoryResult, { kind: "thread-repository-file" }>;
type Changes = Extract<ThreadRepositoryResult, { kind: "thread-repository-diff" }> & {
  readonly expectedVersion: AggregateVersion;
};
type Access = NonNullable<Repository["fileAccess"]>;
type AgentAccess = NonNullable<Repository["agentAccess"]>;
type Action = (signal: AbortSignal) => Promise<void>;

const accessChoices = [
  { id: "inspect", label: "Inspect" },
  { id: "read", label: "Read" },
  { id: "edit", label: "Edit" },
] as const;

const agentChoices = [
  { id: "off", label: "Off" },
  { id: "read", label: "Read" },
  { id: "edit", label: "Edit" },
] as const;

function selectionLabel({ head, plainFolder }: Repository) {
  if (plainFolder) return head === undefined ? "Plain folder unavailable" : "Plain folder";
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

/** These permissions belong to one thread and never add a Project folder. */
export default function ThreadRepositoriesDialog(
  props: RepositoryControls & {
    readonly threadId: ThreadId;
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
            error instanceof CheckoutThreadClientFailure
              ? error.message
              : "Could not verify the folder or repository. Refresh and try again.",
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
        { kind: THREAD_COMMAND.checkout.readRepositories, threadId, expectedVersion: version },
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

  async function change(command: ThreadRepositoryCommand, signal: AbortSignal) {
    // A dispatched index receipt cannot be reused, even if the reply is lost.
    if (command.kind === THREAD_COMMAND.checkout.updateRepositoryIndex) {
      setDiffs((all) => withoutDiff(all, command.checkoutId));
    }
    const result = await client.execute(command, signal);
    if (signal.aborted) return;
    if (command.kind === THREAD_COMMAND.checkout.updateRepositoryIndex) {
      if (
        result.kind !== "thread-repository-index-updated" ||
        result.threadId !== threadId ||
        result.checkoutId !== command.checkoutId ||
        result.selectionVersion !== command.expectedSelectionVersion ||
        result.scope !== command.scope
      )
        throw new Error("Unexpected repository index update");
    } else if (result.kind !== "thread-repositories-updated" || result.threadId !== threadId) {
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
  const locked = dirty || busy || props.unavailable === true;
  const attachVersion = locked || selection?.stopping ? undefined : selection?.selectionVersion;

  function attach(
    kind:
      | typeof THREAD_COMMAND.checkout.selectFolder
      | typeof THREAD_COMMAND.checkout.selectRepository,
  ) {
    if (attachVersion === undefined) return;
    void run(async (signal) => {
      const picked = await props.bridge.selectProjectRoot(THREAD_ROUTE.checkout);
      if (signal.aborted || picked.kind === "cancelled") return;
      await change(
        {
          ...scope,
          kind,
          expectedSelectionVersion: attachVersion,
          receiptId: decodeBindingReceiptId(picked.receiptId),
        },
        signal,
      );
    });
  }

  async function saveFile(): Promise<boolean> {
    if (!dirty || props.plan || !editing || !selection || props.unavailable || selection.stopping)
      return false;
    const { checkoutId, relativePath, metadata } = editing;
    let saved = false;
    await run(async (signal) => {
      const result = await client.execute(
        {
          ...scope,
          kind: THREAD_COMMAND.checkout.saveRepositoryFile,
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
      label="Thread folders and repositories"
      labelledBy={title}
      describedBy={description}
      onClose={close}
    >
      <OctantDialogHeader title="Thread folders and repositories" titleId={title} />
      <p id={description}>
        Attachments start at Inspect with agent access off. You can give the agent access to files
        and repository diffs in this thread. Access lasts until you revoke it and never includes
        shell access. Attach a main repository before its linked worktrees.
        {props.plan ? " Plan access allows reading only." : ""}
      </p>
      {problem === undefined ? null : <OctantAlert tone="warning">{problem}</OctantAlert>}
      {props.unavailable ? (
        <OctantAlert tone="warning">
          Folder and repository access is unavailable. Copy any unsaved edits before closing.
        </OctantAlert>
      ) : null}
      {selection?.stopping === true ? (
        <p role="status">Previous access is stopping. Refresh to check again.</p>
      ) : null}
      <div className="thread-repositories__list">
        {selection?.repositories.length === 0 ? (
          <p>No folders or repositories attached yet.</p>
        ) : null}
        {selection?.repositories.map((repository) => {
          const { checkoutId } = repository;
          const target = {
            ...scope,
            checkoutId,
            expectedSelectionVersion: selection.selectionVersion,
          };
          const current = editing?.checkoutId === checkoutId ? editing : undefined;
          const changes = diffs.get(checkoutId);
          return (
            <RepositorySection
              key={checkoutId}
              repository={repository}
              hasWorktrees={selection.repositories.some((other) => other.worktreeOf === checkoutId)}
              plan={props.plan}
              locked={locked}
              stopping={selection.stopping === true}
              onRemove={() =>
                void run((signal) =>
                  change({ ...target, kind: THREAD_COMMAND.checkout.removeRepository }, signal),
                )
              }
              onAccess={(fileAccess) =>
                void run((signal) =>
                  change(
                    { ...target, kind: THREAD_COMMAND.checkout.setRepositoryAccess, fileAccess },
                    signal,
                  ),
                )
              }
              onAgentAccess={(agentAccess) =>
                void run((signal) =>
                  change(
                    {
                      ...target,
                      kind: THREAD_COMMAND.checkout.setRepositoryAgentAccess,
                      agentAccess,
                    },
                    signal,
                  ),
                )
              }
              changes={changes?.expectedVersion === version ? changes : undefined}
              onDiff={(which) =>
                void run(async (signal) => {
                  setDiffs((all) => withoutDiff(all, checkoutId));
                  const result = await client.execute(
                    { ...target, kind: THREAD_COMMAND.checkout.readRepositoryDiff, scope: which },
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
                  setDiffs((all) =>
                    new Map(all).set(checkoutId, { ...result, expectedVersion: version }),
                  );
                })
              }
              onUpdateIndex={(which, indexReceipt) =>
                void run((signal) =>
                  change(
                    {
                      ...target,
                      kind: THREAD_COMMAND.checkout.updateRepositoryIndex,
                      scope: which,
                      indexReceipt,
                    },
                    signal,
                  ),
                )
              }
              onOpen={(path) =>
                void run(async (signal) => {
                  let relativePath;
                  try {
                    relativePath = decodeCodeRelativePath(path);
                  } catch {
                    setProblem(
                      repository.plainFolder
                        ? "Enter a file path relative to this folder."
                        : "Enter a file path relative to this repository.",
                    );
                    return;
                  }
                  const result = await client.execute(
                    { ...target, kind: THREAD_COMMAND.checkout.openRepositoryFile, relativePath },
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
      <OctantDialogFooter>
        <OctantButton type="button" variant="ghost" disabled={locked} onClick={refresh}>
          Refresh
        </OctantButton>
        <OctantButton type="button" variant="secondary" onClick={close}>
          Close
        </OctantButton>
        <OctantButton
          type="button"
          variant="secondary"
          disabled={attachVersion === undefined}
          onClick={() => attach(THREAD_COMMAND.checkout.selectFolder)}
        >
          Attach folder
        </OctantButton>
        <OctantButton
          type="button"
          variant="solid"
          disabled={attachVersion === undefined}
          onClick={() => attach(THREAD_COMMAND.checkout.selectRepository)}
        >
          Attach repository
        </OctantButton>
      </OctantDialogFooter>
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
  readonly hasWorktrees: boolean;
  readonly locked: boolean;
  readonly plan: boolean;
  readonly stopping: boolean;
  readonly onAccess: (access: Access) => void;
  readonly onAgentAccess: (access: AgentAccess) => void;
  readonly onRemove: () => void;
  readonly changes: Changes | undefined;
  readonly onDiff: (which: Changes["scope"]) => void;
  readonly onUpdateIndex: UpdateIndex;
  readonly onOpen: (path: string) => void;
  readonly children: React.ReactNode;
}) {
  const [path, setPath] = useState("");
  const fileField = useId();
  const agentField = useId();
  const { repository, locked, changes } = props;
  const access = repository.fileAccess ?? "inspect";
  const agentAccess = repository.agentAccess ?? "off";
  const available = !props.stopping && repository.head !== undefined;
  const supportsDiffs = !repository.plainFolder && !repository.worktreeOf;
  const agentOptions = agentChoices.map((option) => {
    let reason: string | undefined;
    if (option.id === "edit" && props.plan) reason = "Plan access allows reading only.";
    else if (option.id === "edit" && access !== "edit") reason = "Set file access to Edit first.";
    else if (option.id === "read" && access === "inspect")
      reason = "Set file access to Read or Edit first.";
    else if (
      !available &&
      (option.id === "edit" || (option.id === "read" && agentAccess === "off"))
    )
      reason = repository.plainFolder ? "Folder unavailable." : "Checkout unavailable.";
    return {
      ...option,
      disabled: reason !== undefined,
      ...(reason === undefined ? {} : { disabledReason: reason }),
    };
  });
  return (
    <section className="thread-repositories__section" aria-label={repository.canonicalRoot}>
      <div>
        <strong>{repository.canonicalRoot}</strong>
        {repository.worktreeOf ? <p>Linked worktree · Files only</p> : null}
        {props.hasWorktrees ? (
          <p>Removing this repository also detaches its linked worktrees.</p>
        ) : null}
        <div title={repository.checkoutId}>{selectionLabel(repository)}</div>
      </div>
      <div className="thread-repositories__access">
        <div>
          <label htmlFor={fileField}>File access</label>
          <OctantSelectField
            id={fileField}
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
        </div>
        <div>
          <label htmlFor={agentField}>Agent access</label>
          <OctantSelectField
            id={agentField}
            aria-label="Agent access"
            disabled={locked || props.stopping}
            options={agentOptions}
            value={agentAccess}
            onValueChange={(value) => {
              const choice = agentOptions.find((option) => option.id === value && !option.disabled);
              if (choice !== undefined && choice.id !== agentAccess) props.onAgentAccess(choice.id);
            }}
          />
        </div>
        <OctantButton type="button" variant="ghost" disabled={locked} onClick={props.onRemove}>
          Remove
        </OctantButton>
      </div>
      {agentAccess === "off" ? null : (
        <p>
          Lowering file access below {agentAccess === "edit" ? "Edit" : "Read"} turns agent access
          off.
        </p>
      )}
      {!available || access === "inspect" ? null : (
        <>
          {!supportsDiffs ? null : (
            <div className="thread-repositories__actions">
              {(["unstaged", "staged"] as const).map((which) => (
                <OctantButton
                  key={which}
                  type="button"
                  variant="secondary"
                  disabled={locked}
                  onClick={() => props.onDiff(which)}
                >
                  {which === "staged" ? "Staged changes" : "Unstaged changes"}
                </OctantButton>
              ))}
            </div>
          )}
          {!supportsDiffs || changes === undefined ? null : (
            <div className="thread-repositories__diff">
              <p>
                {changes.paths.length} {changes.scope}{" "}
                {changes.paths.length === 1 ? "file" : "files"}
                {changes.diff.truncated ? " · Partial diff" : ""}
              </p>
              {changes.diff.text === "" ? null : <pre>{changes.diff.text}</pre>}
              {access === "edit" && !props.plan && !locked ? (
                <IndexAction
                  root={repository.canonicalRoot}
                  changes={changes}
                  onUpdateIndex={props.onUpdateIndex}
                />
              ) : null}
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
            <OctantButton type="submit" variant="secondary" disabled={locked || path === ""}>
              Open file
            </OctantButton>
          </form>
          {props.children}
        </>
      )}
    </section>
  );
}

type UpdateIndex = (scope: Changes["scope"], receipt: NonNullable<Changes["indexReceipt"]>) => void;

function IndexAction(props: {
  readonly root: Repository["canonicalRoot"];
  readonly changes: Changes;
  readonly onUpdateIndex: UpdateIndex;
}) {
  const [review, setReview] = useState<Changes>();
  const opener = useRef<HTMLButtonElement>(null);
  const { changes } = props;
  const { indexReceipt, scope, paths, diff } = changes;
  if (indexReceipt === undefined || diff.truncated || paths.length === 0 || diff.text === "")
    return null;
  const action = scope === "unstaged" ? "Stage" : "Unstage";
  const label = action + " changes";
  return (
    <div className="thread-repositories__actions">
      <OctantButton
        ref={opener}
        type="button"
        variant="secondary"
        onClick={() => setReview(changes)}
      >
        {label}
      </OctantButton>
      <OctantDialogPresence>
        {review === changes ? (
          <OctantConfirmDialog
            title={`${label}?`}
            confirmLabel={label}
            restoreFocus={opener}
            onCancel={() => setReview(undefined)}
            onConfirm={() => {
              setReview(undefined);
              props.onUpdateIndex(scope, indexReceipt);
            }}
          >
            {action} the reviewed changes from the {scope} diff for <bdi>{props.root}</bdi>?
          </OctantConfirmDialog>
        ) : null}
      </OctantDialogPresence>
    </div>
  );
}
