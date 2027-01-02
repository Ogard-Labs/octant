import { THREAD_ROUTE, THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import {
  readRemoteSessionStanding,
  RESTRICTED_REMOTE_SESSION,
  type RemoteSessionBridge,
  type RemoteSessionStanding,
} from "@octant/client-runtime";
import { decodeStableHostId } from "@octant/contracts/remote-access";
import {
  LOCAL_HOST_ID,
  decodeMentionableThreadId,
  decodeCheckoutAttachmentId,
  decodeCheckoutAttachmentMediaType,
  decodeFolderlessAttachmentId,
  decodeFolderlessSubmissionId,
  decodeFolderAttachmentId,
  decodeFolderAttachmentMediaType,
  decodeThreadId,
  decodeFolderTurnId,
  decodeFolderTurnRequestId,
  decodeThreadWorkingDirectory,
} from "@octant/contracts";
import type { ProjectSummary } from "@octant/contracts/projects";
import type { Todo, TodoThreadLink } from "@octant/contracts/todos";
import type { ProviderInstanceId, ProviderModelId } from "@octant/contracts/providers";
import { buildModelPickerGroups } from "@octant/domain";
import { pairedTodoThreadTitle } from "@octant/domain/automatic-model-policy";
import { useContext, useEffect, useMemo, useState } from "react";
import { useProviderController } from "../providers/useProviderController";
import { firstSelectableProviderSelection } from "../providers/firstSelectableProviderSelection";
import { useProjectController } from "../projects/useProjectController";
import { GuardrailDefaultsContext } from "../checkout/GuardrailLevelIndicator";
import { useCheckoutThreadController } from "../checkout/useCheckoutThreadController";
import { planCheckoutThreadCreate } from "../checkout/checkoutThreadCreate";
import type { CheckoutComposerSubmitInput } from "../checkout/composer/CheckoutComposerAdapter";
import type { ComposerStashTodo } from "../composer/composerStashDraft";
import { ComposerStashScopeContext } from "../composer/ComposerStashControls";
import { NewTaskDraftsContext, NewTaskDraftScopeContext } from "../composer/useNewTaskPrompt";
import {
  DraftThreadWorkspace,
  type DraftThreadWorkspaceProps,
} from "../shell/DraftThreadWorkspace";
import {
  createRemoteExtensionClient,
  createRemoteProductClients,
} from "../remote/remoteProductClients";
import { RemoteWorkspace } from "../remote/RemoteWorkspace";
import { usePairedComposerStashScope } from "../remote/usePairedComposerStashScope";
import { OctantTextarea } from "../ui/base/OctantTextarea";
import { OctantAlert } from "../ui/base/OctantAlert";

/** The ordinary draft, with every read and command bound to the Project's host. */
export function RemoteTodoDraft(props: {
  readonly bridge: RemoteSessionBridge;
  readonly hostId: string;
  readonly ownerWindowId?: string;
  readonly hostName?: string;
  readonly connected: boolean;
  readonly project?: ProjectSummary;
  readonly todo?: Todo;
  /** A note or prompt to begin with, which the thread keeps no link to. */
  readonly text?: { readonly id: string; readonly text: string };
  readonly todoListHostId?: string;
  readonly canRestoreTodo?: (source: ComposerStashTodo) => boolean | Promise<boolean>;
  readonly thread?: TodoThreadLink;
  readonly onCreated: (link: TodoThreadLink) => Promise<void>;
  readonly onClose: () => void;
}) {
  const clients = useMemo(
    () => createRemoteProductClients(props.bridge, { threadEvents: "poll" }),
    [props.bridge],
  );
  const [standing, setStanding] = useState<RemoteSessionStanding>(RESTRICTED_REMOTE_SESSION);
  useEffect(() => {
    setStanding(RESTRICTED_REMOTE_SESSION);
    const connection = props.connected ? props.bridge.connection() : undefined;
    if (connection === undefined) return;
    let current = true;
    void readRemoteSessionStanding(connection).then((answer) => {
      if (current) setStanding(answer);
    });
    return () => {
      current = false;
    };
  }, [props.bridge, props.connected]);
  const extensionClient = useMemo(
    () => createRemoteExtensionClient(props.bridge, standing),
    [props.bridge, standing],
  );
  const mode = props.project?.type ?? props.thread?.mode ?? THREAD_ROUTE.text;
  const providers = useProviderController({ client: clients.provider });
  const projects = useProjectController({ activeMode: mode, client: clients.project });
  const checkoutThread = useCheckoutThreadController({
    client: clients[THREAD_ROUTE.checkout],
    navigationRefreshMs: 0,
  });
  const groups = useMemo(
    () =>
      buildModelPickerGroups({
        instances: providers.instances,
        observedByInstance: providers.observedByInstance,
        providerOrder: providers.defaults.providerOrder,
        hiddenModels: providers.defaults.hiddenModels,
        mode,
      }),
    [providers.instances, providers.observedByInstance, providers.defaults, mode],
  );
  const [selection, select] = useState<{
    readonly providerInstanceId: ProviderInstanceId;
    readonly modelId: ProviderModelId;
  }>();
  const model = selection ?? firstSelectableProviderSelection(groups);
  const [source, setSource] = useState(props.todo);
  const [thread, setThread] = useState(props.thread);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [turnError, setTurnError] = useState<string>();
  const [unsentPrompt, setUnsentPrompt] = useState("");
  const draftScope = JSON.stringify([
    "remote-todo",
    props.ownerWindowId,
    props.hostId,
    props.todo?.id ?? props.text?.id,
  ]);
  const drafts = useContext(NewTaskDraftsContext);
  const windowId = props.ownerWindowId ?? drafts?.windowId;
  const stashScope = usePairedComposerStashScope(
    props.bridge,
    props.hostId,
    props.connected && standing.actsAsHostPerson,
    windowId,
  );
  const seed =
    props.todo === undefined
      ? (props.text?.text ?? "")
      : `${props.todo.title}${props.todo.notes === "" ? "" : `\n\n${props.todo.notes}`}`;
  const project =
    projects.allProjects.find((candidate) => String(candidate.id) === String(props.project?.id)) ??
    props.project;
  const projectForSelection = (projectId: string | undefined) => {
    if (projectId === undefined) return undefined;
    return (
      projects.allProjects.find((candidate) => String(candidate.id) === String(projectId)) ??
      (project !== undefined && String(project.id) === String(projectId) ? project : undefined)
    );
  };
  const refuseCreate = (message: string): false => {
    setError(message);
    return false;
  };
  const keepUnsentPrompt = (prompt: string): void => {
    setUnsentPrompt(prompt);
    setTurnError(
      "The thread was created, but its first message could not be confirmed. Check the thread before copying the message below to retry.",
    );
  };
  const link = async (threadId: string) => {
    const value = {
      hostId: decodeStableHostId(props.hostId),
      threadId: decodeMentionableThreadId(threadId),
      mode,
    };
    setSource(undefined);
    try {
      if (source !== undefined) await props.onCreated(value);
    } finally {
      if (globalThis.indexedDB !== undefined) {
        void import("../composer/composerStashStore")
          .then(({ discardComposerNewTaskRecovery }) =>
            discardComposerNewTaskRecovery(draftScope, windowId),
          )
          .catch(() => undefined);
      }
      setThread(value);
    }
  };
  const createCode = async (input: CheckoutComposerSubmitInput): Promise<boolean> => {
    if (project?.type !== THREAD_ROUTE.checkout || model === undefined || !props.connected)
      return false;

    setBusy(true);
    setError(undefined);
    let durable = false;
    try {
      const prepared = await checkoutThread.execute({
        kind: "prepare-code-project-checkout",
        projectId: project.id,
      });
      if (prepared?.kind !== "checkout-prepared")
        return refuseCreate(
          checkoutThread.lastExecuteError.current?.message ??
            "The Project's checkout could not be prepared.",
        );
      const plan = planCheckoutThreadCreate({
        composer: input,
        prepared,
        projectId: project.id,
        providerInstanceId: model.providerInstanceId,
        modelId: model.modelId,
        threadId: crypto.randomUUID(),
        timestamp: new Date().toISOString(),
        title: pairedTodoThreadTitle(input.prompt),
      });
      if (plan.kind === "rejected") return refuseCreate(plan.message);
      const created = await checkoutThread.execute(plan.command);
      if (created?.kind !== "thread-created" && created?.kind !== "managed-thread-created")
        return refuseCreate(
          checkoutThread.lastExecuteError.current?.message ??
            "That computer refused to create the thread.",
        );
      durable = true;
      await link(String(created.thread.id));
      const attachmentIds = [];
      for (const file of input.images ?? []) {
        const attachmentId = decodeCheckoutAttachmentId(crypto.randomUUID());
        await clients[THREAD_ROUTE.checkout].putAttachment({
          threadId: created.thread.id,
          attachmentId,
          displayName: file.name,
          mediaType: decodeCheckoutAttachmentMediaType(file.type),
          bytes: new Uint8Array(await file.arrayBuffer()),
        });
        attachmentIds.push(attachmentId);
      }
      const started = await checkoutThread.startThreadTurn({
        threadId: created.thread.id,
        checkoutId:
          created.kind === "managed-thread-created"
            ? created.checkout.id
            : created.thread.checkoutId,
        prompt: input.prompt,
        ...(input.computerUseSelection === undefined
          ? {}
          : { computerUseSelection: input.computerUseSelection }),
        ...(input.extensionSelections === undefined
          ? {}
          : { extensionSelections: input.extensionSelections }),
        ...(attachmentIds.length === 0 ? {} : { attachmentIds }),
        ...(input.threadMentionIds === undefined
          ? {}
          : { threadMentionIds: input.threadMentionIds }),
      });
      if (!started) {
        keepUnsentPrompt(input.prompt);
      }
      return true;
    } catch (failure) {
      if (durable) {
        keepUnsentPrompt(input.prompt);
        return true;
      }
      setError(failure instanceof Error ? failure.message : "The thread could not be created.");
      return false;
    } finally {
      setBusy(false);
    }
  };
  const create: DraftThreadWorkspaceProps["onCreateThread"] = async (
    prompt,
    selectedProjectId,
    images,
    _mentions,
    _issue,
    _linear,
    _computer,
    _extensions,
    _execution,
    _persistence,
    modelOptionValues,
    _terminalSession,
    workingFolder,
  ) => {
    if (model === undefined || !props.connected) return false;
    const selectedProject = projectForSelection(
      selectedProjectId === undefined ? undefined : String(selectedProjectId),
    );
    if (selectedProjectId !== undefined && selectedProject === undefined)
      return refuseCreate("The selected Project is no longer available.");
    if (mode !== THREAD_ROUTE.text && selectedProject === undefined)
      return refuseCreate("The Project is no longer available.");
    if (selectedProject !== undefined && selectedProject.type !== mode)
      return refuseCreate("Choose a different Project for this thread.");
    if (selectedProject?.type === THREAD_ROUTE.checkout) return false;

    setBusy(true);
    setError(undefined);
    try {
      if (mode === THREAD_ROUTE.text) {
        const created = await clients[THREAD_ROUTE.text].execute({
          kind: THREAD_COMMAND.text.create,
          title: pairedTodoThreadTitle(prompt),
          ...(selectedProject === undefined ? {} : { projectId: selectedProject.id }),
        });
        if (created.kind !== "thread-created")
          return refuseCreate("That computer refused to create the thread.");
        await link(String(created.thread.id));
        try {
          const selected = await clients[THREAD_ROUTE.text].execute({
            kind: THREAD_COMMAND.text.changeProvider,
            threadId: created.thread.id,
            expectedVersion: created.thread.version,
            providerInstanceId: model.providerInstanceId,
            modelId: model.modelId,
            ...(modelOptionValues === undefined ? {} : { modelOptionValues }),
          });
          if (selected.kind !== "thread-updated") {
            keepUnsentPrompt(prompt);
            return true;
          }
          const attachmentIds = [];
          for (const file of images ?? []) {
            const attachment = await clients[THREAD_ROUTE.text].upload({
              threadId: created.thread.id,
              attachmentId: decodeFolderlessAttachmentId(crypto.randomUUID()),
              displayName: file.name,
              mediaType: file.type,
              bytes: new Uint8Array(await file.arrayBuffer()),
            });
            attachmentIds.push(attachment.id);
          }
          const currentVersion =
            attachmentIds.length === 0
              ? selected.thread.version
              : (await clients[THREAD_ROUTE.text].thread(selected.thread.id)).thread.version;
          const submissionId = decodeFolderlessSubmissionId(crypto.randomUUID());
          try {
            const sent = await clients[THREAD_ROUTE.text].execute({
              kind: THREAD_COMMAND.text.sendTurn,
              threadId: selected.thread.id,
              expectedVersion: currentVersion,
              submissionId,
              prompt,
              ...(attachmentIds.length === 0 ? {} : { attachmentIds }),
            });
            if (sent.kind !== "turn-created") keepUnsentPrompt(prompt);
          } catch {
            const confirmed = await clients[THREAD_ROUTE.text]
              .thread(created.thread.id)
              .then((view) =>
                view.turns.some(
                  (turn) =>
                    turn.submissionId !== undefined &&
                    String(turn.submissionId) === String(submissionId),
                ),
              )
              .catch(() => false);
            if (!confirmed) keepUnsentPrompt(prompt);
          }
        } catch {
          keepUnsentPrompt(prompt);
        }
      } else if (selectedProject?.type === THREAD_ROUTE.folder) {
        const created = await clients.folderThread.execute({
          kind: THREAD_COMMAND.folder.create,
          threadId: decodeThreadId(crypto.randomUUID()),
          projectId: selectedProject.id,
          bindingRevisionId: selectedProject.bindingRevisionId,
          title: pairedTodoThreadTitle(prompt),
          providerInstanceId: model.providerInstanceId,
          modelId: model.modelId,
          hostId: LOCAL_HOST_ID,
          ...(workingFolder ?? { workingDirectory: decodeThreadWorkingDirectory(".") }),
          ...(modelOptionValues === undefined ? {} : { modelOptionValues }),
        });
        if (!("kind" in created) || created.kind !== "thread-created")
          return refuseCreate("That computer refused to create the thread.");
        await link(String(created.thread.id));
        try {
          const attachmentIds = [];
          for (const file of images ?? []) {
            const attachmentId = decodeFolderAttachmentId(crypto.randomUUID());
            await clients.folderTurn.putAttachment({
              threadId: created.thread.id,
              attachmentId,
              displayName: file.name,
              mediaType: decodeFolderAttachmentMediaType(file.type),
              bytes: new Uint8Array(await file.arrayBuffer()),
            });
            attachmentIds.push(attachmentId);
          }
          const started = await clients.folderTurn.startFirstTurn({
            kind: THREAD_COMMAND.folder.startTurn,
            requestId: decodeFolderTurnRequestId(crypto.randomUUID()),
            turnId: decodeFolderTurnId(crypto.randomUUID()),
            threadId: created.thread.id,
            prompt,
            ...(_computer === undefined ? {} : { computerUseSelection: _computer }),
            ...(_extensions === undefined ? {} : { extensionSelections: _extensions }),
            ...(_mentions === undefined ? {} : { threadMentionIds: _mentions }),
            ...(attachmentIds.length === 0 ? {} : { attachmentIds }),
            authority: {
              hostId: LOCAL_HOST_ID,
              projectId: selectedProject.id,
              bindingRevisionId: selectedProject.bindingRevisionId,
              ...(created.thread.workingFolderId === undefined
                ? {}
                : { workingFolderId: created.thread.workingFolderId }),
              workingDirectory:
                created.thread.workingDirectory ?? decodeThreadWorkingDirectory("."),
              confinementPosture: "project-root-confined",
              providerInstanceId: model.providerInstanceId,
              modelId: model.modelId,
            },
          });
          if (started.kind !== "accepted") {
            keepUnsentPrompt(prompt);
          }
        } catch {
          keepUnsentPrompt(prompt);
        }
      }
      return true;
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "The thread could not be created.");
      return false;
    } finally {
      setBusy(false);
    }
  };
  if (thread !== undefined)
    return (
      <>
        {turnError === undefined ? null : <OctantAlert tone="warning">{turnError}</OctantAlert>}
        {unsentPrompt === "" ? null : (
          <OctantTextarea aria-label="Unsent first message" readOnly value={unsentPrompt} />
        )}
        <RemoteWorkspace
          clients={clients}
          mode={thread.mode}
          connected={props.connected}
          actsAsHostPerson={standing.actsAsHostPerson}
          readOnly={standing.accessLevel === "read-only"}
          canWatchVideoClips={
            standing !== RESTRICTED_REMOTE_SESSION &&
            (standing.actsAsHostPerson || standing.accessLevel !== undefined)
          }
          extensionClient={extensionClient}
          {...(props.hostName === undefined ? {} : { hostName: props.hostName })}
          initialThread={thread}
          stashScope={stashScope}
        />
      </>
    );
  if (project === undefined && mode !== THREAD_ROUTE.text)
    return <OctantAlert tone="warning">The Project is no longer available.</OctantAlert>;
  return (
    <>
      <p className="oct-meta">On {props.hostName ?? "paired computer"}</p>
      {props.connected ? null : (
        <OctantAlert tone="warning">
          This computer cannot be reached. Your draft is kept here until it reconnects.
        </OctantAlert>
      )}
      <ComposerStashScopeContext.Provider value={stashScope}>
        <NewTaskDraftScopeContext.Provider value={draftScope}>
          {/* A folder thread takes that computer's own level, which this window has
              not read, so its composer names none rather than this computer's. */}
          <GuardrailDefaultsContext.Provider value={undefined}>
            <DraftThreadWorkspace
              mode={mode}
              {...(project === undefined
                ? {}
                : { projectId: project.id, projectName: project.name })}
              {...(project === undefined || project.type === THREAD_ROUTE.text
                ? {}
                : { projectRoot: project.binding.canonicalRoot })}
              projects={project === undefined ? [] : [project]}
              providerGroups={groups}
              {...(model === undefined
                ? {}
                : {
                    selectedProviderInstanceId: model.providerInstanceId,
                    selectedModelId: model.modelId,
                  })}
              onSelectProvider={select}
              onCreateThread={create}
              onCreateCheckoutThread={createCode}
              codeExecute={checkoutThread.execute}
              checkoutSettings={checkoutThread.bootstrap?.settings ?? null}
              onCancel={props.onClose}
              creating={busy || !props.connected}
              {...(error === undefined ? {} : { errorMessage: error })}
              pendingPrompt={seed}
              {...(props.todo === undefined
                ? {}
                : {
                    todoSource: {
                      seed,
                      current:
                        source === undefined
                          ? undefined
                          : {
                              todoId: String(source.id),
                              title: source.title,
                              listHostId: props.todoListHostId ?? props.hostId,
                            },
                      canRestore: (saved) =>
                        saved.todoId === String(props.todo?.id) &&
                        (props.canRestoreTodo?.(saved) ?? false),
                      change: (saved) => setSource(saved === undefined ? undefined : props.todo),
                    },
                  })}
            />
          </GuardrailDefaultsContext.Provider>
        </NewTaskDraftScopeContext.Provider>
      </ComposerStashScopeContext.Provider>
    </>
  );
}
