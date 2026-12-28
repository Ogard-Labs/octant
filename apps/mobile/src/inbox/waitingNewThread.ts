import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { MobileModelOption } from "@octant/client-runtime";
import type { CodeNewThreadWorkspace, ProviderModelOptionValues } from "@octant/contracts";
import type { WaitingMessage, WaitingStart } from "../outbox/outbox";
import type { FileToWait } from "../outbox/outboxStore";
import { WAITING_FILES_COPY } from "../outbox/waitingFilesCopy";
import { MOBILE_COPY } from "../copy";
import type { MobileCreateMode } from "./createModePresentation";
import { defaultAttachmentName } from "./thread/imageBytes";
import type { HeldAttachment } from "./useNewThreadAttachments";

/** What a New thread draft holds when its computer cannot be reached. */
export interface NewThreadDraftToWait {
  readonly mode: MobileCreateMode;
  readonly ownFolder: boolean;
  readonly project: { readonly projectId: string; readonly name: string } | undefined;
  readonly model: Pick<MobileModelOption, "providerInstanceId" | "modelId"> | undefined;
  readonly modelOptionValues: ProviderModelOptionValues;
  readonly workspace: CodeNewThreadWorkspace | undefined;
  /** What the computer has to be asked about before the thread is made. */
  readonly needsComputer: Readonly<
    Record<
      "terminal" | "coordinator" | "check" | "branch" | "todo" | "issue" | "unanswered",
      boolean
    >
  >;
}

/**
 * The thread as it can wait, under ids chosen now, or why this one cannot: its
 * computer has a part in it that is answered on this page, not later.
 */
export function newThreadToWait(
  draft: NewThreadDraftToWait,
  newId: () => string,
):
  | {
      readonly status: "ready";
      readonly mode: MobileCreateMode;
      readonly threadId: string;
      readonly start: WaitingStart;
    }
  | { readonly status: "refused"; readonly why: string } {
  for (const [need, asked] of Object.entries(draft.needsComputer))
    if (asked)
      return {
        status: "refused",
        why: WAITING_FILES_COPY.notWhileAway[need as keyof typeof draft.needsComputer],
      };
  const model = {
    ...(draft.model === undefined
      ? {}
      : { providerInstanceId: draft.model.providerInstanceId, modelId: draft.model.modelId }),
    ...(Object.keys(draft.modelOptionValues).length === 0
      ? {}
      : { modelOptionValues: draft.modelOptionValues }),
  };
  const threadId = newId();
  if (draft.ownFolder)
    // Made as Code, as Send does; an older computer answers with Work.
    return {
      status: "ready",
      mode: THREAD_ROUTE.checkout,
      threadId,
      start: { ...model, projectId: newId(), ownFolder: true },
    };
  if (draft.mode === THREAD_ROUTE.text)
    return { status: "ready", mode: THREAD_ROUTE.text, threadId, start: model };
  if (draft.project === undefined)
    return {
      status: "refused",
      why:
        draft.mode === THREAD_ROUTE.checkout
          ? MOBILE_COPY.codeNoProject
          : MOBILE_COPY.workNoProject,
    };
  return {
    status: "ready",
    mode: draft.mode,
    threadId,
    start: {
      ...model,
      projectId: draft.project.projectId,
      projectName: draft.project.name,
      ...(draft.mode === THREAD_ROUTE.checkout && draft.workspace !== undefined
        ? { workspace: draft.workspace }
        : {}),
    },
  };
}

export function heldToWait(held: ReadonlyArray<HeldAttachment>): ReadonlyArray<FileToWait> {
  return held.map((file) => ({
    id: file.id,
    displayName:
      file.displayName === MOBILE_COPY.attachUnnamed
        ? defaultAttachmentName(file.mediaType, file.id)
        : file.displayName,
    mediaType: file.mediaType,
    ...(file.bytes !== undefined
      ? { copy: { bytes: file.bytes } }
      : file.uri !== undefined
        ? { copy: { uri: file.uri } }
        : {}),
  }));
}

export function heldFromWaiting(files: ReadonlyArray<FileToWait>): ReadonlyArray<HeldAttachment> {
  return files.flatMap(({ copy, displayName, id, mediaType }) =>
    copy === undefined ? [] : [{ id, displayName, mediaType, ...copy }],
  );
}

/** What the Outbox calls a thread that does not exist yet. */
export function waitingStartTitle(message: Pick<WaitingMessage, "mode" | "start">): string {
  if (message.start?.projectName !== undefined)
    return WAITING_FILES_COPY.newThreadIn(message.start.projectName);
  return WAITING_FILES_COPY.newThread;
}
