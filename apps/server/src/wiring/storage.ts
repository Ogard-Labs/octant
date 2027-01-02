import {
  decodeFolderThreadRewound,
  decodeThreadId,
  decodeProviderInstanceId,
  decodeProviderModelId,
  decodeWindowId,
  LOCAL_HOST_ID,
  type Thread,
  type PaneId,
  type WorkspaceLayoutNode,
  type WorkspaceTab,
} from "@octant/contracts";
import { turnAttachmentOwnership } from "../attachments/turnAttachmentOwnership";
import type { CodeOperationEventStore } from "../checkout/codeOperationEventStore";
import type { FolderTurnProjection } from "../folder/folderTurnProjection";
import { Schema } from "effect";
import { admitDesktopBroker } from "../desktopBrokerAdmission";
import { Choices, requireAccess } from "../storage/storageProfiles";
import { pinLocalRoot, type LocalRoot } from "../storage/local/localStorage";
import { decodeStorageCommand, decodeStorageResult } from "@octant/contracts/storage";
import type { CodeOperationEventFrame } from "@octant/contracts/code-operation-events";
import { THREAD_PROTOCOL, THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { defaultShellSettings, enabledModes, isToolAllowedByAllowlist } from "@octant/domain";
import { activePaneContext, windowAdmitsProject } from "@octant/domain/shell-policy";
import { threadRoute } from "@octant/domain/thread-policy";
import type { FolderBrowseService } from "../folderBrowseService";
import { authenticateRoutePrincipal, retainRouteAdmissionCurrent } from "../principalRouteContext";
import { isRoutineHostScope } from "../routineHostScope";
import { isLocalRendererOrigin, isLoopbackHostname, loopbackCorsHeaders } from "../shellRoutes";
import { digest } from "../storage/storageJournal";
import type { StorageService } from "../storage/storageService";
import { storageRecipient } from "../storage/storageTools";
import { documentScopeResolver } from "./cloudDocuments";
import { readBoundedResponseBody } from "../extensions/boundedResponseBody";

function active(layout: WorkspaceLayoutNode, id: PaneId): WorkspaceTab | undefined {
  return layout.kind === "split"
    ? (active(layout.first, id) ?? active(layout.second, id))
    : layout.paneId === id
      ? layout.surface
      : undefined;
}
type Input = Parameters<typeof documentScopeResolver>[0] & {
  readonly codeBoardEventStore: Pick<CodeOperationEventStore, "rewoundTurnIds">;
  readonly folderTurnProjection: FolderTurnProjection;
  readonly folderBrowseService: Pick<FolderBrowseService, "resolveCandidate">;
  readonly resolveThreadStrict: (threadId: string) => boolean;
  readonly storage: StorageService;
};

function posture(thread: Thread, strict: boolean) {
  return digest(
    JSON.stringify([
      thread.providerInstanceId,
      thread.modelId,
      thread.projectId,
      thread.workingFolderId,
      thread.workingDirectory,
      thread.bindingRevisionId,
      thread.repositoryId,
      thread.checkoutId,
      thread.executionPolicy,
      thread.access,
      thread.autoApprove,
      thread.toolConstraints,
      thread.toolsOff,
      thread.coordinatorThreadId,
      // The place of a retired setting, kept so grants saved before still match.
      null,
      strict,
    ]),
  );
}

// A temporary change and switch back must not silently reactivate a grant.
// Replay never invokes this listener and no provider access is required.
export function watchStorageAuthority(
  input: Pick<Input, "persistence" | "resolveThreadStrict"> & {
    readonly storage: Pick<StorageService, "hasLinks" | "pauseChanged">;
  },
) {
  return input.persistence.journal.subscribeCommitted(({ events }) => {
    for (const event of events) {
      // These rewinds are keyed by request or operation, not by thread.
      if (
        event.aggregateType === THREAD_PROTOCOL.folderTurn &&
        event.eventName === "thread.folder-rewound@1"
      ) {
        input.storage.pauseChanged(decodeFolderThreadRewound(event.payload).threadId);
        continue;
      }
      if (
        event.aggregateType === THREAD_PROTOCOL.checkoutOperation &&
        event.eventName === "thread.checkout.operation-event-recorded@1"
      ) {
        // The journal validated the frame. Avoid decoding every token a second time.
        const frame = event.payload as CodeOperationEventFrame;
        if (
          frame.event.kind === "operation-result" &&
          frame.event.result.kind === "thread-rewound" &&
          frame.event.result.scope !== "files"
        )
          input.storage.pauseChanged(frame.threadId);
        continue;
      }
      if (!["thread.text", "thread.folder", "thread.checkout"].includes(event.aggregateType))
        continue;
      const id = String(event.aggregateId);
      if (!input.storage.hasLinks(id)) continue;
      if (
        [
          "thread.transcript-rewound@1",
          "thread.completion-confirmed@1",
          "thread.text.deleted@1",
        ].includes(event.eventName)
      ) {
        input.storage.pauseChanged(id);
      } else if (event.eventName === "thread.updated@1") {
        const thread = input.persistence.readThread(decodeThreadId(id));
        input.storage.pauseChanged(
          id,
          thread &&
            thread.lifecycle === "active" &&
            !thread.markedDoneAt &&
            !thread.completedAt &&
            !thread.completionConfirmed
            ? posture(thread, input.resolveThreadStrict(id))
            : undefined,
        );
      }
    }
  });
}

export function storageAdmission(input: Input) {
  const { persistence } = input;
  const admitDocument = documentScopeResolver(input);
  const owns = turnAttachmentOwnership(
    input.persistence,
    input.folderTurnProjection,
    input.codeBoardEventStore,
  );
  return async (owner: string, id: string, signal: AbortSignal) => {
    const window = decodeWindowId(owner),
      threadId = decodeThreadId(id);
    const initial = persistence.readThread(threadId);
    if (
      !initial ||
      initial.lifecycle !== "active" ||
      input.isPairedDeviceScope(window) ||
      isRoutineHostScope(window)
    )
      return;
    const mode = threadRoute(initial);
    const projectId = initial.projectId;
    const bound =
      mode === THREAD_ROUTE.text
        ? undefined
        : projectId &&
          (await admitDocument(
            window,
            mode === THREAD_ROUTE.checkout && initial.checkoutId
              ? { mode, threadId, projectId, checkoutId: initial.checkoutId }
              : { mode: THREAD_ROUTE.folder, threadId, projectId },
            signal,
          ));
    if (mode !== THREAD_ROUTE.text && !bound) return;
    const get = () => {
      if (
        signal.aborted ||
        !input.windowAuthorityStore.currentAuthority(window) ||
        input.isPairedDeviceScope(window)
      )
        return;
      const thread = persistence.readThread(threadId);
      if (
        !thread ||
        threadRoute(thread) !== mode ||
        thread.projectId !== projectId ||
        thread.lifecycle !== "active" ||
        thread.completedAt ||
        thread.markedDoneAt ||
        thread.completionConfirmed ||
        thread.coordinatorThreadId ||
        thread.toolsOff ||
        !isToolAllowedByAllowlist(thread.toolConstraints ?? [], "octant_storage")
      )
        return;
      const recipient = storageRecipient(
        thread,
        persistence.readProviderInstance(thread.providerInstanceId),
      );
      if (!recipient) return;
      const evidence = bound?.();
      if (bound && !evidence) return;
      if (mode === THREAD_ROUTE.text) {
        const workspace = persistence.readWindowWorkspace(window)?.workspace;
        if (
          workspace?.activeMode !== mode ||
          workspace.windowId !== window ||
          !enabledModes(
            persistence.readShellSettings()?.settings ?? defaultShellSettings(),
          ).includes(mode)
        )
          return;
        const pane = activePaneContext(workspace, mode);
        const surface = active(workspace.layouts[mode], workspace.activePaneIds[mode]);
        if (
          pane.host !== LOCAL_HOST_ID ||
          pane.projectId !== (projectId ?? null) ||
          surface?.kind !== "thread" ||
          surface.mode !== mode ||
          surface.threadId !== threadId ||
          ("hostId" in surface &&
            surface.hostId !== undefined &&
            surface.hostId !== LOCAL_HOST_ID) ||
          !windowAdmitsProject(workspace, mode, projectId ?? null)
        )
          return;
        if (projectId) {
          const project = persistence.readProject(projectId);
          if (project?.type !== mode || project.lifecycle !== "active") return;
        }
      }
      const strict = input.resolveThreadStrict(id);
      return {
        threadId: id,
        posture: posture(thread, strict),
        attached: (attachmentId: string) => owns(mode, threadId, attachmentId),
        projectId,
        recipient: digest(recipient),
        strict,
        plan: evidence?.plan ?? false,
        binding: digest(
          JSON.stringify([mode, threadId, thread.createdAt, projectId, evidence?.bindingId]),
        ),
      };
    };
    const scope = get();
    if (!scope) return;
    return {
      ...scope,
      current: () => {
        try {
          const live = get();
          return (
            !!live &&
            live.binding === scope.binding &&
            live.recipient === scope.recipient &&
            live.posture === scope.posture &&
            live.strict === scope.strict &&
            live.plan === scope.plan
          );
        } catch {
          return false;
        }
      },
    };
  };
}

export function wireStorageRoutes(input: Input) {
  const { storage, windowAuthorityStore: store } = input;
  storage.bind(storageAdmission(input));
  const receipts = new Choices<LocalRoot>(32);
  const owner = (id: ReturnType<typeof decodeWindowId>) => {
    const authority = store.currentAuthority(id);
    requireAccess(authority && !input.isPairedDeviceScope(id) && !isRoutineHostScope(id));
    return JSON.stringify([id, authority.generation, authority.rendererGeneration]);
  };
  const selection = Schema.decodeUnknownSync(
    Schema.Struct({ windowId: Schema.NonEmptyString, absolutePath: Schema.NonEmptyString }),
    { onExcessProperty: "error" },
  );
  return async (request: Request): Promise<Response | undefined> => {
    const url = new URL(request.url);
    if (url.pathname === "/api/desktop/storage-folder-receipts") {
      const headers = { "cache-control": "no-store" };
      const admission = admitDesktopBroker({
        request,
        desktopBridgeSecret: input.options.desktopBridgeSecret,
        now: Date.now(),
      });
      if (
        !isLoopbackHostname(url.hostname) ||
        request.method !== "POST" ||
        url.search ||
        admission.status !== "admitted" ||
        admission.kind !== "desktop-bridge"
      )
        return new Response(null, { status: 403, headers });
      try {
        const bytes = await readBoundedResponseBody(
          new Response(request.body, { headers: request.headers }),
          16384,
          "Folder choice too large",
        );
        const picked = selection(
          JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)),
        );
        const id = decodeWindowId(picked.windowId),
          window = owner(id);
        const root = await pinLocalRoot(picked.absolutePath);
        requireAccess(!request.signal.aborted && window === owner(id));
        const expiresAt = Date.now() + 120000;
        return Response.json(
          { receiptId: receipts.put(window, root), expiresAt },
          { status: 201, headers },
        );
      } catch {
        return new Response(null, { status: 400, headers });
      }
    }
    if (url.pathname !== "/api/storage") return;
    const origin = request.headers.get("origin");
    const allowed =
      isLoopbackHostname(url.hostname) &&
      (origin === null ||
        isLocalRendererOrigin(origin, url, input.options.allowedRendererHttpOrigin));
    const headers = {
      ...loopbackCorsHeaders(
        allowed ? origin : null,
        "POST, OPTIONS",
        "content-type, x-octant-window-capability",
      ),
      "cache-control": "no-store",
    };
    const refuse = (status: number) => Response.json({ outcome: "refused" }, { headers, status });
    if (!allowed || url.search) return refuse(403);
    if (request.method === "OPTIONS") return new Response(null, { headers, status: 204 });
    if (request.method !== "POST") return refuse(405);
    let caller;
    try {
      caller = authenticateRoutePrincipal({ request, store, now: Date.now() });
    } catch {
      return refuse(401);
    }
    const { scopeId: windowId, abortSignal } = caller;
    if (
      caller.principal.kind !== "local-window" ||
      input.isPairedDeviceScope(windowId) ||
      isRoutineHostScope(windowId)
    )
      return refuse(403);
    const current = retainRouteAdmissionCurrent({ request, store, context: caller, now: Date.now });
    const signal = abortSignal ? AbortSignal.any([abortSignal, request.signal]) : request.signal;
    if (!current() || signal.aborted) return refuse(403);
    let command;
    try {
      const bytes = await readBoundedResponseBody(
        new Response(request.body, { headers: request.headers }),
        11250348,
        "Storage request too large",
      );
      command = decodeStorageCommand(
        JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)),
      );
    } catch {
      return refuse(400);
    }
    if (!current() || signal.aborted) return refuse(403);
    try {
      const result = await storage.request(
        {
          windowId,
          windowSession: owner(windowId),
          signal,
          current: () => current() && !signal.aborted,
          reviewTarget: (target) => {
            const providerInstanceId = decodeProviderInstanceId(target.provider);
            const recipient = storageRecipient(
              { providerInstanceId, modelId: decodeProviderModelId(target.model) },
              input.persistence.readProviderInstance(providerInstanceId),
            );
            return recipient ? digest(recipient) : undefined;
          },
          pickedFolder: (id) => receipts.get(owner(windowId), id, true),
          resolveFolder: (candidate) =>
            input.folderBrowseService.resolveCandidate(windowId, candidate, {
              requireOriginalPath: true,
            }),
        },
        command,
      );
      if (!current() || signal.aborted) return refuse(403);
      return Response.json(decodeStorageResult(result), { headers });
    } catch {
      return refuse(500);
    }
  };
}
