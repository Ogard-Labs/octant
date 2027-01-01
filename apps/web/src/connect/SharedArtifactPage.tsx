import { connectLibrarySizeWords } from "@octant/client-runtime/connect-library-words";
import {
  connectSharedBothWords,
  connectSharedMissingMediaWords,
  connectSharedRefusalWords,
  connectSharedRightLabel,
  connectSharedStandingWords,
  connectSharedWorkWords,
} from "@octant/client-runtime/connect-shared-words";
import {
  CANVAS_SCHEMA_VERSION,
  decodeCanvasActor,
  decodeCanvasBlock,
  decodeCanvasBlockId,
  decodeCanvasId,
  decodeCanvasPlanTaskId,
  decodeCanvasVersionId,
  decodeUtcTimestamp,
  type CanvasBlock,
  type CanvasDefinition,
  type CanvasFrameTheme,
  type CanvasId,
  type CanvasVersionHistoryEntry,
  type CanvasVersionId,
} from "@octant/contracts";
import type { ConnectSharedId } from "@octant/contracts/connect-shared";
import type {
  ConnectSharedHostShare,
  ConnectSharedPageHistoryAuthor,
  ConnectSharedPageMeta,
  ConnectSharedPagePassedOver,
  ConnectSharedPageTarget,
} from "@octant/contracts/connect-shared-host";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import type { CanvasChoiceRuntime } from "../canvas/blocks/ChoiceBlock";
import type { DesignAssetRuntime } from "../canvas/blocks/designDocument";
import { designRunRuntimeFor } from "../canvas/blocks/designRunningFrame";
import type { DiagramBoardLayoutRuntime } from "../canvas/blocks/DiagramBoard";
import type { CanvasVideoRuntime } from "../canvas/blocks/GeneratedVideoBlock";
import type { PlanTaskRuntime } from "../canvas/blocks/PlanBlock";
import type { CanvasDocumentEditRuntime } from "../canvas/blocks/TextBlocks";
import { CanvasView } from "../canvas/CanvasView";
import type { RichTextBlockInsert } from "../canvas/editor/RichTextEditor";
import { useCanvasEditSession } from "../canvas/useCanvasEditSession";
import { useCanvasLookFaces } from "../canvas/useCanvasLookFaces";
import type { HubAdministrationBridge } from "../shell/hostBridge";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogFooter, OctantDialogHeader } from "../ui/base/OctantDialogParts";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import { OctantMenu } from "../ui/base/OctantMenu";
import { ArrowLeft, Copy, Ellipsis, History, Users } from "../ui/icons";
import { connectDay, connectUsedAgo } from "./connectWindowWords";
import { ConnectSharedNumbers } from "./ConnectSharedPrompts";
import type { ConnectSharedCopyTarget } from "./ConnectSharedSection";
import { useConnectShares, type ConnectShares } from "./useConnectShares";
import "./connect-shared.css";

const SHARED_READONLY_CHOICE: CanvasChoiceRuntime = {
  kind: "read-only",
  reason: "Choices cannot be answered on a shared artifact.",
};

const SHARED_GUEST_ACTOR = decodeCanvasActor({
  kind: "local-user",
  actorId: "00000000-0000-4000-8000-000000000000",
});

const FALLBACK_CANVAS_ID = decodeCanvasId("00000000-0000-4000-8000-000000000000");

function editFailureMessage(
  result: { readonly kind: string; readonly message?: string },
  fallback: string,
): string {
  return typeof result.message === "string" && result.message.length > 0
    ? result.message
    : fallback;
}

function starterBlock(kind: RichTextBlockInsert): CanvasBlock {
  const blockId = `${kind}-${globalThis.crypto.randomUUID()}`;
  return decodeCanvasBlock(
    kind === "callout"
      ? { blockId, schemaVersion: CANVAS_SCHEMA_VERSION, kind, tone: "info", text: "Note" }
      : {
          blockId,
          schemaVersion: CANVAS_SCHEMA_VERSION,
          kind,
          columns: [
            { id: "column-1", label: "Column 1", type: "text" },
            { id: "column-2", label: "Column 2", type: "text" },
          ],
          rows: [[null, null]],
        },
  );
}

function resolveHostUrl(serverUrl: string, path: string): string {
  try {
    return new URL(path, serverUrl).toString();
  } catch {
    return path;
  }
}

export interface SharedArtifactPageProps {
  readonly hub: HubAdministrationBridge;
  readonly serverUrl: string;
  readonly target: ConnectSharedPageTarget;
  readonly onClose: () => void;
  readonly onOpenCopied?: ((copied: ConnectSharedCopyTarget) => void) | undefined;
}

/**
 * Dedicated page for a shared artifact (or 30-day kept work), outside any
 * Project or thread. Reuses CanvasView with only the read/edit capabilities
 * permitted by docs/design/connect-shared-artifacts.md: no comments, no choice
 * answers, no network in prototypes, no export, no share-on, and no agent tools.
 */
export function SharedArtifactPage(props: SharedArtifactPageProps) {
  const shares = useConnectShares(props.hub, { for: "page" });
  const [selectedVersionId, setSelectedVersionId] = useState<CanvasVersionId>();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string>();
  const [canvasId, setCanvasId] = useState<CanvasId>();
  const [versionId, setVersionId] = useState<CanvasVersionId>();
  const [sequence, setSequence] = useState(1);
  const [headSequence, setHeadSequence] = useState<number>();
  const headSequenceRef = useRef<number | undefined>(undefined);
  const updateHeadSequence = useCallback((next: number | undefined) => {
    headSequenceRef.current = next;
    setHeadSequence(next);
  }, []);
  const [definition, setDefinition] = useState<CanvasDefinition>();
  const [meta, setMeta] = useState<ConnectSharedPageMeta>();

  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyEntries, setHistoryEntries] = useState<ReadonlyArray<CanvasVersionHistoryEntry>>(
    [],
  );
  const [historyAuthors, setHistoryAuthors] = useState<
    Readonly<Record<string, ConnectSharedPageHistoryAuthor>>
  >({});
  const [historyCapped, setHistoryCapped] = useState(false);
  const [historyPassedOver, setHistoryPassedOver] = useState<
    ReadonlyArray<ConnectSharedPagePassedOver>
  >([]);

  const [peopleOpen, setPeopleOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState<"one" | "all">();
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [confirmPartialCopy, setConfirmPartialCopy] = useState(false);
  const [recoveryWorkMeta, setRecoveryWorkMeta] = useState<{
    readonly workId: string;
    readonly meta: ConnectSharedPageMeta;
  }>();
  const partialTitleId = useId();
  const partialDescId = useId();
  const [actionMessage, setActionMessage] = useState<string>();
  const [actionError, setActionError] = useState<string>();
  const [preservedWorkId, setPreservedWorkId] = useState<string>();
  const preservedWorkIdRef = useRef<string | undefined>(undefined);
  const preserveInFlightRef = useRef<Promise<
    { readonly ok: true; readonly workId?: string } | { readonly ok: false }
  > | null>(null);
  const setPreservedWork = useCallback((next: string | undefined) => {
    preservedWorkIdRef.current = next;
    setPreservedWorkId(next);
  }, []);

  const [loadedTargetKey, setLoadedTargetKey] = useState<string>();
  const loadedTargetKeyRef = useRef<string | undefined>(undefined);
  const setLoadedTarget = useCallback((next: string | undefined) => {
    loadedTargetKeyRef.current = next;
    setLoadedTargetKey(next);
  }, []);
  const loadTokenRef = useRef(0);
  const isWork = props.target.kind === "work";
  const shareId = props.target.kind === "share" ? props.target.share : meta?.share;

  const targetKeyOf = (target: ConnectSharedPageTarget): string =>
    target.kind === "work"
      ? `work:${target.workId}`
      : `share:${String(target.share)}:${target.versionId === undefined ? "head" : String(target.versionId)}`;

  const activeTarget = useMemo<ConnectSharedPageTarget>(
    () =>
      props.target.kind === "work"
        ? props.target
        : {
            kind: "share",
            share: props.target.share,
            ...(selectedVersionId === undefined ? {} : { versionId: selectedVersionId }),
          },
    [props.target, selectedVersionId],
  );
  const activeTargetKey = targetKeyOf(activeTarget);

  const loadPage = useCallback(
    async (currentShares: ConnectShares, target: ConnectSharedPageTarget, silent = false) => {
      const token = (loadTokenRef.current += 1);
      const key = targetKeyOf(target);
      if (!silent) {
        setLoading(true);
        if (loadedTargetKeyRef.current !== key) {
          setDefinition(undefined);
          setVersionId(undefined);
          setLoadedTarget(undefined);
        }
      }
      setLoadError(undefined);
      try {
        const answer = await currentShares.pageGet(target);
        if (loadTokenRef.current !== token) return;
        setMeta(answer.meta);
        if (answer.outcome.kind === "ready") {
          setCanvasId(answer.outcome.version.canvasId);
          setVersionId(answer.outcome.version.versionId);
          setSequence(answer.outcome.version.sequence);
          if (target.kind === "share" && target.versionId === undefined) {
            updateHeadSequence(answer.outcome.version.sequence);
          }
          setDefinition(answer.outcome.version.definition);
          setLoadedTarget(key);
        } else {
          setDefinition(undefined);
          setVersionId(undefined);
          setLoadedTarget(undefined);
          setLoadError(
            answer.outcome.kind === "unavailable"
              ? answer.outcome.reason
              : "This shared artifact cannot be opened.",
          );
        }
      } catch {
        if (loadTokenRef.current !== token) return;
        if (
          !silent ||
          loadedTargetKeyRef.current !== key ||
          (target.kind === "share" && target.versionId !== undefined)
        ) {
          setDefinition(undefined);
          setVersionId(undefined);
          setLoadedTarget(undefined);
        }
        setLoadError("Could not load this shared artifact.");
      } finally {
        if (loadTokenRef.current === token) setLoading(false);
      }
    },
    [setLoadedTarget, updateHeadSequence],
  );

  const loadHistory = useCallback(async (currentShares: ConnectShares, share: ConnectSharedId) => {
    try {
      const answer = await currentShares.pageHistory(share);
      setHistoryCapped(answer.isCapped);
      setHistoryPassedOver(answer.passedOver);
      setHistoryAuthors(answer.authors);
      if (answer.outcome.kind === "ready") {
        setHistoryEntries(answer.outcome.history.entries);
        const latest = answer.outcome.history.entries[0];
        if (latest !== undefined) updateHeadSequence(latest.sequence);
      }
    } catch {
      // Leave existing history visible if a background refresh fails.
    }
  }, []);

  // Reset selected historical version when opening a different share/work item.
  const targetIdentity =
    props.target.kind === "work"
      ? `work:${props.target.workId}`
      : `share:${String(props.target.share)}`;
  useEffect(() => {
    setSelectedVersionId(props.target.kind === "share" ? props.target.versionId : undefined);
    updateHeadSequence(undefined);
    setDefinition(undefined);
    setVersionId(undefined);
    setLoadedTarget(undefined);
    setPreservedWork(undefined);
    setRecoveryWorkMeta(undefined);
    preserveInFlightRef.current = null;
  }, [targetIdentity, setLoadedTarget, setPreservedWork, updateHeadSequence]);

  useEffect(() => {
    if (shares === undefined) return;
    void loadPage(shares, activeTarget);
  }, [shares?.pageGet, activeTarget, loadPage]);

  // Refresh the shared page automatically when the status reports a newer change or right change.
  const targetShareId = props.target.kind === "share" ? props.target.share : undefined;
  const liveOther =
    targetShareId === undefined
      ? undefined
      : shares?.status?.others.find((each) => each.share === targetShareId);
  const liveChangedStamp =
    liveOther === undefined
      ? `${targetIdentity}:none`
      : [
          targetIdentity,
          liveOther.may,
          liveOther.changedAt ?? "",
          JSON.stringify(liveOther.standing),
          String(liveOther.unsent ?? false),
          liveOther.both?.versionId ?? "",
          String(liveOther.isNearlyFull ?? false),
        ].join("|");
  const prevLiveStampRef = useRef(liveChangedStamp);
  const prevTargetIdentityRef = useRef(targetIdentity);
  useEffect(() => {
    if (prevTargetIdentityRef.current !== targetIdentity) {
      prevTargetIdentityRef.current = targetIdentity;
      prevLiveStampRef.current = liveChangedStamp;
      return;
    }
    if (prevLiveStampRef.current === liveChangedStamp) return;
    prevLiveStampRef.current = liveChangedStamp;
    if (shares === undefined || targetShareId === undefined) return;
    void loadPage(shares, activeTarget, true);
    if (historyOpen) void loadHistory(shares, targetShareId);
  }, [liveChangedStamp, targetIdentity]);

  useEffect(() => {
    if (shares === undefined || !historyOpen || props.target.kind !== "share") return;
    void loadHistory(shares, props.target.share);
  }, [shares?.pageHistory, historyOpen, props.target, loadHistory]);

  const isCurrentVersion = selectedVersionId === undefined;
  const effectiveMay = isWork ? meta?.may : (liveOther?.may ?? meta?.may);
  const effectiveStanding = isWork ? meta?.standing : (liveOther?.standing ?? meta?.standing);
  const standingAllowsEdit =
    effectiveStanding?.kind === "in-step" || effectiveStanding?.kind === "refused";
  const canEdit =
    !isWork &&
    isCurrentVersion &&
    effectiveMay === "edit" &&
    standingAllowsEdit &&
    shares !== undefined &&
    props.target.kind === "share";
  const canEditRef = useRef(canEdit);
  canEditRef.current = canEdit;
  const [closing, setClosing] = useState(false);
  const closingRef = useRef(false);

  const commitDocument = useCallback(
    async (draft: CanvasDefinition | undefined, expectedSequence: number) => {
      if (
        draft === undefined ||
        shares === undefined ||
        props.target.kind !== "share" ||
        canvasId === undefined
      ) {
        return { kind: "denied" as const, message: "Cannot save edits right now." };
      }
      const nextVersionId = decodeCanvasVersionId(globalThis.crypto.randomUUID());
      try {
        const answer = await shares.pageEdit({
          share: props.target.share,
          edit: {
            kind: "document",
            command: {
              kind: "canvas-document-revise",
              canvasId,
              versionId: nextVersionId,
              title: draft.title,
              blocks: draft.blocks,
              ...(draft.directions === undefined ? {} : { directions: draft.directions }),
              ...(draft.document === undefined ? {} : { document: draft.document }),
              actor: SHARED_GUEST_ACTOR,
              expectedSequence,
              schemaVersion: CANVAS_SCHEMA_VERSION,
              issuedAt: decodeUtcTimestamp(new Date().toISOString()),
            },
          },
        });
        if (answer.result.kind === "accepted") {
          const nextSeq =
            "sequence" in answer.result ? answer.result.sequence : expectedSequence + 1;
          setSequence(nextSeq);
          updateHeadSequence(nextSeq);
          setDefinition(draft);
          if ("versionId" in answer.result) setVersionId(answer.result.versionId);
          void loadPage(shares, activeTarget, true);
          return { kind: "accepted" as const, nextSequence: nextSeq };
        }
        if ("denialCode" in answer.result && answer.result.denialCode === "stale-version") {
          return {
            kind: "stale" as const,
            message: editFailureMessage(answer.result, "This shared artifact changed."),
          };
        }
        return {
          kind: "denied" as const,
          message: editFailureMessage(answer.result, "Could not save edits right now."),
        };
      } catch {
        return { kind: "denied" as const, message: "Could not save edits right now." };
      }
    },
    [activeTarget, canvasId, loadPage, props.target, shares],
  );

  const editSession = useCanvasEditSession<CanvasDefinition | undefined>({
    baseValue: definition,
    baseSequence: sequence,
    editable: canEdit,
    onCommit: commitDocument,
  });

  const preserveDirtyDraft = useCallback(
    (
      draftToSave: CanvasDefinition,
    ): Promise<{ readonly ok: true; readonly workId?: string } | { readonly ok: false }> => {
      if (preserveInFlightRef.current !== null) return preserveInFlightRef.current;
      if (shares === undefined || props.target.kind !== "share" || canvasId === undefined) {
        return Promise.resolve({ ok: false });
      }
      const share = props.target.share;
      const run = (async (): Promise<
        { readonly ok: true; readonly workId?: string } | { readonly ok: false }
      > => {
        try {
          const answer = await shares.pageEdit({
            share,
            edit: {
              kind: "preserve-work",
              command: {
                kind: "canvas-document-revise",
                canvasId,
                versionId: decodeCanvasVersionId(globalThis.crypto.randomUUID()),
                title: draftToSave.title,
                blocks: draftToSave.blocks,
                ...(draftToSave.directions === undefined
                  ? {}
                  : { directions: draftToSave.directions }),
                ...(draftToSave.document === undefined ? {} : { document: draftToSave.document }),
                actor: SHARED_GUEST_ACTOR,
                expectedSequence: editSession.getBaseSequence(),
                schemaVersion: CANVAS_SCHEMA_VERSION,
                issuedAt: decodeUtcTimestamp(new Date().toISOString()),
              },
            },
          });
          if (answer.result.kind === "accepted") {
            const savedWorkId =
              answer.workId ??
              answer.shares.work?.find((entry) => entry.share === share && entry.kind === "unsent")
                ?.workId;
            const cleared = editSession.discardIfUnchanged(draftToSave);
            if (cleared) {
              setPreservedWork(savedWorkId);
              setActionError(undefined);
              setActionMessage(
                "Editing access ended. Your unsaved edits were saved to this computer for 30 days.",
              );
            } else if (!canEditRef.current) {
              setPreservedWork(savedWorkId);
            }
            return savedWorkId === undefined ? { ok: true } : { ok: true, workId: savedWorkId };
          }
          setActionError(
            editFailureMessage(
              answer.result,
              "Editing access ended and your unsaved edits could not be saved.",
            ),
          );
          return { ok: false };
        } catch {
          setActionError("Editing access ended and your unsaved edits could not be saved.");
          return { ok: false };
        } finally {
          preserveInFlightRef.current = null;
        }
      })();
      preserveInFlightRef.current = run;
      return run;
    },
    [
      canvasId,
      editSession.discardIfUnchanged,
      editSession.getBaseSequence,
      props.target,
      setPreservedWork,
      shares,
    ],
  );

  // If editing permission is lost (or the share ends/holds) before autosave settles,
  // immediately preserve the dirty buffer locally as 30-day kept work without granting
  // any further editing authority on the share.
  const prevCanEditRef = useRef(canEdit);
  useEffect(() => {
    const wasEditable = prevCanEditRef.current;
    prevCanEditRef.current = canEdit;
    if (canEdit && preservedWorkIdRef.current !== undefined && editSession.dirty) {
      setPreservedWork(undefined);
      return;
    }
    if (
      wasEditable &&
      !canEdit &&
      isCurrentVersion &&
      editSession.dirty &&
      editSession.draft !== undefined
    ) {
      void preserveDirtyDraft(editSession.draft);
    }
  }, [
    canEdit,
    editSession.dirty,
    editSession.draft,
    isCurrentVersion,
    preserveDirtyDraft,
    setPreservedWork,
  ]);

  const isActiveTargetLoaded = loadedTargetKey === activeTargetKey && definition !== undefined;
  const displayedDefinition = !isActiveTargetLoaded
    ? undefined
    : isCurrentVersion
      ? (editSession.draft ?? definition)
      : definition;

  // Shared design assets (pictures & block fonts) through the desktop bridge.
  const designAssetRuntime = useMemo<DesignAssetRuntime | undefined>(() => {
    if (shares === undefined || versionId === undefined) return undefined;
    const inFlight = new Map<string, ReturnType<ConnectShares["pageDesignAssets"]>>();
    const load = (blockId: string) => {
      const existing = inFlight.get(blockId);
      if (existing !== undefined) return existing;
      const promise = shares
        .pageDesignAssets({ target: activeTarget, blockId: decodeCanvasBlockId(blockId) })
        .catch(() => {
          inFlight.delete(blockId);
          return {
            kind: "unavailable" as const,
            canvasId: canvasId ?? FALLBACK_CANVAS_ID,
            reason: "Images unavailable.",
          };
        });
      inFlight.set(blockId, promise);
      return promise;
    };
    return {
      resolve: async (blockId) => {
        const outcome = await load(blockId);
        return outcome.kind === "ready" ? outcome.assets : undefined;
      },
      resolveFonts: async (blockId) => {
        const outcome = await load(blockId);
        return outcome.kind === "ready" ? outcome.resolvedFonts : undefined;
      },
    };
  }, [activeTarget, shares?.pageDesignAssets, versionId]);

  // Shared look fonts (read-only, no external Google Fonts downloads).
  const lookFontsClient = useMemo(
    () =>
      shares === undefined
        ? undefined
        : {
            lookFonts: () => shares.pageLookFonts({ target: activeTarget }),
          },
    [activeTarget, shares?.pageLookFonts],
  );
  useCanvasLookFaces(
    lookFontsClient,
    canvasId ?? ("00000000-0000-4000-8000-000000000000" as CanvasId),
    versionId === undefined ? undefined : String(versionId),
    displayedDefinition?.designSystem,
  );

  // Closed-in prototype runner: network is ALWAYS off for shared artifacts.
  const designRunClient = useMemo(
    () =>
      shares === undefined
        ? undefined
        : {
            runDesign: async (input: {
              readonly canvasId: CanvasId;
              readonly versionId: string;
              readonly blockId: string;
              readonly frameId?: string;
              readonly frameTheme?: CanvasFrameTheme;
            }) => {
              const outcome = await shares.pageDesignRun({
                target: activeTarget,
                blockId: decodeCanvasBlockId(input.blockId),
                ...(input.frameId === undefined ? {} : { frameId: input.frameId }),
                ...(input.frameTheme === undefined ? {} : { frameTheme: input.frameTheme }),
              });
              if (outcome.kind === "ready") {
                return {
                  kind: "ready" as const,
                  url: resolveHostUrl(props.serverUrl, outcome.page),
                };
              }
              return {
                kind: "refused" as const,
                reason:
                  outcome.kind === "unavailable"
                    ? outcome.reason
                    : "This prototype could not be started.",
              };
            },
          },
    [activeTarget, props.serverUrl, shares?.pageDesignRun],
  );

  const designRunRuntime = useMemo(
    () =>
      canvasId === undefined || versionId === undefined
        ? undefined
        : designRunRuntimeFor(designRunClient, {
            canvasId,
            versionId: String(versionId),
            runsOnOpen: true,
            networkOn: false,
          }),
    [canvasId, designRunClient, versionId],
  );

  const videoRuntime = useMemo<CanvasVideoRuntime | undefined>(() => {
    if (shares === undefined || versionId === undefined) return undefined;
    return {
      ticket: async (blockId) => {
        const outcome = await shares.pageVideoTicket({
          target: activeTarget,
          blockId: decodeCanvasBlockId(blockId),
        });
        if (outcome.kind === "ready") {
          return {
            kind: "ready",
            url: resolveHostUrl(props.serverUrl, outcome.url),
            expiresAt: outcome.expiresAt,
          };
        }
        return {
          kind: "unavailable",
          reason:
            outcome.kind === "unavailable" ? outcome.reason : "Video playback is unavailable.",
        };
      },
    };
  }, [activeTarget, props.serverUrl, shares?.pageVideoTicket, versionId]);

  const documentEditRuntime = useMemo<CanvasDocumentEditRuntime | undefined>(() => {
    if (!canEdit) return undefined;
    return {
      canUndo: editSession.canUndo,
      canRedo: editSession.canRedo,
      onUndo: editSession.undo,
      onRedo: editSession.redo,
      onSave: () => {
        void editSession.flush();
      },
      allowProjectFonts: false,
      ...(editSession.staleConflict === undefined
        ? {}
        : {
            staleConflict: editSession.staleConflict,
            onDiscardReload: () => {
              editSession.discard();
              if (shares !== undefined) void loadPage(shares, activeTarget);
            },
          }),
      ...(editSession.errorMessage === undefined ? {} : { errorMessage: editSession.errorMessage }),
      onUpdateBlock: (updatedBlock, coalesceKey) => {
        editSession.edit((current) => {
          if (current === undefined) return current;
          return {
            ...current,
            blocks: current.blocks.map((block) =>
              String(block.blockId) === String(updatedBlock.blockId) ? updatedBlock : block,
            ),
          };
        }, coalesceKey);
      },
      onDeleteBlock: (blockId) => {
        editSession.edit((current) => {
          if (current === undefined || current.blocks.length <= 1) return current;
          return {
            ...current,
            blocks: current.blocks.filter((block) => String(block.blockId) !== blockId),
          };
        });
      },
      onInsertBlockAfter: (blockId, kind) => {
        editSession.edit((current) => {
          if (current === undefined) return current;
          const index = current.blocks.findIndex((block) => String(block.blockId) === blockId);
          if (index === -1) return current;
          const next = [...current.blocks];
          next.splice(index + 1, 0, starterBlock(kind));
          return { ...current, blocks: next };
        });
      },
      onAddBlockAfter: (blockId, added) => {
        editSession.edit((current) => {
          if (current === undefined) return current;
          const index = current.blocks.findIndex((block) => String(block.blockId) === blockId);
          if (index === -1) return current;
          const next = [...current.blocks];
          next.splice(index + 1, 0, added);
          return { ...current, blocks: next };
        });
      },
    };
  }, [activeTarget, canEdit, editSession, loadPage, shares]);

  const layoutRuntime = useMemo<DiagramBoardLayoutRuntime | undefined>(() => {
    if (
      !canEdit ||
      shares === undefined ||
      props.target.kind !== "share" ||
      canvasId === undefined
    ) {
      return undefined;
    }
    const share = props.target.share;
    return {
      onRevise: async (blockId, positions) => {
        if (editSession.hasPendingWork()) {
          const saved = await editSession.flush({ drain: true });
          if (!saved) {
            return {
              kind: "denied",
              message: "Save or discard your edits before moving diagram nodes.",
            };
          }
        }
        const answer = await shares.pageEdit({
          share,
          edit: {
            kind: "layout",
            command: {
              kind: "canvas-diagram-layout-revise",
              canvasId,
              versionId: decodeCanvasVersionId(globalThis.crypto.randomUUID()),
              blockId,
              positions,
              actor: SHARED_GUEST_ACTOR,
              expectedSequence: headSequenceRef.current ?? sequence,
              schemaVersion: CANVAS_SCHEMA_VERSION,
              issuedAt: decodeUtcTimestamp(new Date().toISOString()),
            },
          },
        });
        if (answer.result.kind === "accepted") {
          if ("sequence" in answer.result) updateHeadSequence(answer.result.sequence);
          await loadPage(shares, activeTarget, true);
          return { kind: "accepted" };
        }
        return {
          kind: "denied",
          message: editFailureMessage(answer.result, "Could not save layout changes."),
        };
      },
    };
  }, [
    activeTarget,
    canEdit,
    canvasId,
    editSession,
    loadPage,
    props.target,
    sequence,
    shares,
    updateHeadSequence,
  ]);

  const planRuntime = useMemo<PlanTaskRuntime | undefined>(() => {
    if (
      !canEdit ||
      shares === undefined ||
      props.target.kind !== "share" ||
      canvasId === undefined
    ) {
      return undefined;
    }
    const share = props.target.share;
    return {
      onSetStatus: async (blockId, taskId, status) => {
        if (editSession.hasPendingWork()) {
          const saved = await editSession.flush({ drain: true });
          if (!saved) {
            return {
              kind: "denied",
              message: "Save or discard your edits before updating that item.",
            };
          }
        }
        const answer = await shares.pageEdit({
          share,
          edit: {
            kind: "plan",
            command: {
              kind: "canvas-plan-task-revise",
              canvasId,
              versionId: decodeCanvasVersionId(globalThis.crypto.randomUUID()),
              blockId: decodeCanvasBlockId(blockId),
              taskId: decodeCanvasPlanTaskId(taskId),
              status,
              actor: SHARED_GUEST_ACTOR,
              expectedSequence: headSequenceRef.current ?? sequence,
              schemaVersion: CANVAS_SCHEMA_VERSION,
              issuedAt: decodeUtcTimestamp(new Date().toISOString()),
            },
          },
        });
        if (answer.result.kind === "accepted") {
          if ("sequence" in answer.result) updateHeadSequence(answer.result.sequence);
          await loadPage(shares, activeTarget, true);
          return { kind: "accepted" };
        }
        return {
          kind: "denied",
          message: editFailureMessage(answer.result, "Could not save that change."),
        };
      },
    };
  }, [
    activeTarget,
    canEdit,
    canvasId,
    editSession,
    loadPage,
    props.target,
    sequence,
    shares,
    updateHeadSequence,
  ]);

  const flushPendingEdits = async (failureMessage: string): Promise<boolean> => {
    for (;;) {
      if (preserveInFlightRef.current !== null) {
        const preserved = await preserveInFlightRef.current;
        if (!preserved.ok) {
          setActionError(failureMessage);
          return false;
        }
        continue;
      }
      if (!isCurrentVersion || !editSession.hasPendingWork()) return true;
      if (!canEditRef.current) {
        const currentDraft = editSession.getDraft();
        if (currentDraft === undefined) return true;
        const preserved = await preserveDirtyDraft(currentDraft);
        if (!preserved.ok) {
          setActionError(failureMessage);
          return false;
        }
        continue;
      }
      const saved = await editSession.flush({ drain: true });
      if (!saved) {
        if (preserveInFlightRef.current !== null) continue;
        setActionError(failureMessage);
        return false;
      }
      if (!editSession.hasPendingWork() && preserveInFlightRef.current === null) return true;
    }
  };

  const selectVersion = async (nextVersionId: CanvasVersionId | undefined) => {
    if (nextVersionId === selectedVersionId) {
      if ((!isActiveTargetLoaded || loadError !== undefined) && shares !== undefined) {
        void loadPage(shares, activeTarget);
      }
      return;
    }
    setActionError(undefined);
    if (nextVersionId !== undefined) {
      const ok = await flushPendingEdits(
        "Save or discard your edits before viewing an earlier version.",
      );
      if (!ok) return;
    }
    setSelectedVersionId(nextVersionId);
  };

  const restoreVersion = async (
    targetVersionId: CanvasVersionId,
    options?: { readonly requireLoaded?: boolean },
  ) => {
    if (shares === undefined || props.target.kind !== "share" || canvasId === undefined) return;
    if (
      options?.requireLoaded === true &&
      (!isActiveTargetLoaded || versionId !== targetVersionId || loadError !== undefined)
    ) {
      return;
    }
    setActionError(undefined);
    setActionMessage(undefined);
    if (
      !(await flushPendingEdits("Save or discard your edits before restoring an earlier version."))
    ) {
      return;
    }
    try {
      let expectedSequence = headSequenceRef.current ?? headSequence;
      if (expectedSequence === undefined) {
        const currentHead = await shares.pageGet({ kind: "share", share: props.target.share });
        if (currentHead.outcome.kind === "ready") {
          expectedSequence = currentHead.outcome.version.sequence;
          updateHeadSequence(expectedSequence);
        } else {
          expectedSequence = sequence;
        }
      }
      const answer = await shares.pageEdit({
        share: props.target.share,
        edit: {
          kind: "restore",
          command: {
            kind: "canvas-version-restore",
            canvasId,
            versionId: decodeCanvasVersionId(globalThis.crypto.randomUUID()),
            targetVersionId,
            expectedSequence,
            scope: { kind: "whole-version" },
            acknowledgeConflicts: true,
            actor: SHARED_GUEST_ACTOR,
            issuedAt: decodeUtcTimestamp(new Date().toISOString()),
          },
        },
      });
      if (answer.result.kind === "accepted") {
        if ("sequence" in answer.result) updateHeadSequence(answer.result.sequence);
        setSelectedVersionId(undefined);
        setActionMessage("Restored that version.");
        await loadPage(shares, { kind: "share", share: props.target.share });
        await loadHistory(shares, props.target.share);
      } else {
        setActionError(editFailureMessage(answer.result, "Could not restore that version."));
      }
    } catch {
      setActionError("Could not restore that version.");
    }
  };

  const activeRecoveryWorkId =
    props.target.kind === "work"
      ? props.target.workId
      : isCurrentVersion
        ? (preservedWorkIdRef.current ?? preservedWorkId)
        : undefined;
  const recoveryMissingMedia =
    activeTarget.kind === "work"
      ? meta?.missingMedia
      : activeRecoveryWorkId !== undefined && recoveryWorkMeta?.workId === activeRecoveryWorkId
        ? recoveryWorkMeta.meta.missingMedia
        : meta?.missingMedia;
  const recoveryKeptUntil =
    activeTarget.kind === "work"
      ? meta?.keptUntil
      : activeRecoveryWorkId !== undefined && recoveryWorkMeta?.workId === activeRecoveryWorkId
        ? recoveryWorkMeta.meta.keptUntil
        : meta?.keptUntil;

  const refreshRecoveryWorkMeta = async (workId: string): Promise<boolean> => {
    if (shares === undefined) return false;
    if (activeTarget.kind === "work") {
      await loadPage(shares, activeTarget, true);
      return true;
    }
    const answer = await shares.pageGet({ kind: "work", workId });
    if (answer.meta !== undefined) {
      setRecoveryWorkMeta({ workId, meta: answer.meta });
      return answer.meta.missingMedia !== undefined;
    }
    return false;
  };

  const keepCopy = async () => {
    if (shares === undefined || shares.busy) return;
    setActionError(undefined);
    setActionMessage(undefined);
    if (!(await flushPendingEdits("Could not save your latest edits before keeping a copy."))) {
      return;
    }
    const savedWorkId = isCurrentVersion
      ? (preservedWorkIdRef.current ?? preservedWorkId)
      : undefined;
    const copyFrom: ConnectSharedPageTarget =
      savedWorkId === undefined ? activeTarget : { kind: "work", workId: savedWorkId };
    if (
      copyFrom.kind === "work" &&
      recoveryMissingMedia !== undefined &&
      !recoveryMissingMedia.canFetch
    ) {
      setConfirmPartialCopy(true);
      return;
    }
    const outcome = await shares.run({ kind: "keep-copy", from: copyFrom });
    if (outcome.refused !== undefined) {
      if (outcome.kind === "media-missing" && copyFrom.kind === "work") {
        const hasMissing = await refreshRecoveryWorkMeta(copyFrom.workId);
        if (hasMissing) {
          setConfirmPartialCopy(true);
          return;
        }
      }
      setActionError(outcome.refused);
      return;
    }
    if (outcome.copied !== undefined) {
      setActionMessage(`Kept “${outcome.copied.title}” as your own artifact.`);
      props.onOpenCopied?.(outcome.copied);
    }
  };

  const keepCopyWithoutMissingMedia = async () => {
    if (shares === undefined || shares.busy) return;
    const workId = activeRecoveryWorkId;
    const missing = recoveryMissingMedia;
    if (workId === undefined || missing === undefined) return;
    setActionError(undefined);
    setActionMessage(undefined);
    const outcome = await shares.run({
      kind: "keep-work-without-missing-media",
      workId,
      expectedMissingDigest: missing.digest,
    });
    if (outcome.refused !== undefined) {
      if (outcome.kind === "media-changed") {
        await refreshRecoveryWorkMeta(workId);
      }
      setActionError(outcome.refused);
      return;
    }
    setConfirmPartialCopy(false);
    if (outcome.copied !== undefined) {
      setActionMessage(
        `Kept “${outcome.copied.title}” with placeholders for missing media. Your saved work stays on this computer${recoveryKeptUntil === undefined ? "" : ` until ${connectDay(recoveryKeptUntil, now)}`}.`,
      );
      props.onOpenCopied?.(outcome.copied);
    }
  };

  const cacheMediaForOffline = async () => {
    if (shares === undefined || shares.busy) return;
    setActionError(undefined);
    setActionMessage(undefined);
    const outcome = await shares.run({ kind: "cache-media", target: activeTarget });
    if (outcome.refused !== undefined) {
      setActionError(outcome.refused);
      return;
    }
    setActionMessage("Downloaded media to this computer for offline use.");
    await loadPage(shares, activeTarget, true);
  };

  const confirmLeaveShare = async () => {
    if (shares === undefined || props.target.kind !== "share" || confirmLeave === undefined) return;
    const mode = confirmLeave;
    setConfirmLeave(undefined);
    setActionError(undefined);
    if (!(await flushPendingEdits("Could not save your latest edits before leaving."))) {
      return;
    }
    const outcome = await shares.run({
      kind: "leave",
      share: props.target.share,
      ...(mode === "all" ? { all: true as const } : {}),
    });
    if (outcome.refused !== undefined) setActionError(outcome.refused);
    else props.onClose();
  };

  const confirmDiscardWork = async () => {
    if (shares === undefined || props.target.kind !== "work") return;
    setConfirmDiscard(false);
    const outcome = await shares.run({ kind: "discard-work", workId: props.target.workId });
    if (outcome.refused !== undefined) setActionError(outcome.refused);
    else props.onClose();
  };

  const dismissBoth = async () => {
    if (shares === undefined || props.target.kind !== "share") return;
    await shares.run({ kind: "both-seen", share: props.target.share });
    await loadPage(shares, activeTarget, true);
  };

  const now = Date.now();
  const title = displayedDefinition?.title ?? meta?.title ?? "Shared artifact";
  const fromName = meta?.from.name ?? meta?.from.address ?? "Someone";
  const standing =
    effectiveStanding === undefined ? undefined : connectSharedStandingWords(effectiveStanding);

  const moreItems = isWork
    ? []
    : [
        { value: "remove", label: "Remove from Shared with me" },
        { value: "leave-all", label: `Leave everything from ${fromName}` },
        { value: "report", label: "Report…" },
      ];

  const handleBack = async () => {
    if (closingRef.current) return;
    closingRef.current = true;
    setClosing(true);
    let closed = false;
    try {
      const ok = await flushPendingEdits("Could not save your latest edits before closing.");
      if (!ok) return;
      closed = true;
      props.onClose();
    } finally {
      if (!closed) {
        closingRef.current = false;
        setClosing(false);
      }
    }
  };

  return (
    <div
      className="shared-artifact-page"
      data-testid="shared-artifact-page"
      onKeyDown={(event) => {
        if (canEdit) editSession.handleKeyDown(event);
      }}
    >
      <header className="shared-artifact-page__bar">
        <OctantButton
          disabled={closing}
          onClick={() => void handleBack()}
          size="sm"
          type="button"
          variant="ghost"
        >
          <ArrowLeft aria-hidden="true" size={16} />
          Back
        </OctantButton>

        <div className="shared-artifact-page__heading">
          <h1 className="shared-artifact-page__title">{title}</h1>
          <div className="shared-artifact-page__subtitle">
            <span>
              Shared by {fromName}
              {meta?.from.name !== undefined && meta.from.address !== undefined
                ? ` (${meta.from.address})`
                : ""}
            </span>
            {effectiveMay === undefined ? null : (
              <span className="connect-shared__badge">
                {isWork ? "Kept work" : connectSharedRightLabel(effectiveMay)}
              </span>
            )}
            {editSession.saving ? (
              <span>Saving…</span>
            ) : editSession.dirty ? (
              <span>Unsaved changes</span>
            ) : meta?.unsent === true ? (
              <span>Saved here, sending soon…</span>
            ) : null}
          </div>
        </div>

        <div className="shared-artifact-page__controls">
          {!isWork ? (
            <>
              <OctantButton
                aria-expanded={historyOpen}
                onClick={() => setHistoryOpen((open) => !open)}
                size="sm"
                type="button"
                variant={historyOpen ? "secondary" : "ghost"}
              >
                <History aria-hidden="true" size={16} />
                History
              </OctantButton>
              <OctantButton
                onClick={() => setPeopleOpen(true)}
                size="sm"
                type="button"
                variant="ghost"
              >
                <Users aria-hidden="true" size={16} />
                People
              </OctantButton>
            </>
          ) : null}

          <OctantButton
            disabled={shares?.busy === true || !isActiveTargetLoaded}
            onClick={() => void keepCopy()}
            size="sm"
            type="button"
            variant="secondary"
          >
            <Copy aria-hidden="true" size={16} />
            Keep a copy
          </OctantButton>

          {isWork ? (
            <OctantButton
              disabled={shares?.busy === true}
              onClick={() => setConfirmDiscard(true)}
              size="sm"
              type="button"
              variant="ghost"
            >
              Discard
            </OctantButton>
          ) : (
            <OctantMenu
              align="end"
              items={moreItems}
              onValueChange={(value) => {
                if (value === "remove") setConfirmLeave("one");
                else if (value === "leave-all") setConfirmLeave("all");
                else if (value === "report") setReportOpen(true);
              }}
              selectionMode="action"
              trigger={<Ellipsis aria-hidden="true" size={16} />}
              triggerLabel="More actions"
              value=""
            />
          )}
        </div>
      </header>

      <div className="shared-artifact-page__banners">
        {isWork && meta?.workKind !== undefined ? (
          <OctantAlert tone="neutral">
            {connectSharedWorkWords(meta.workKind)}
            {meta.keptUntil === undefined ? "" : ` Kept until ${connectDay(meta.keptUntil, now)}.`}
          </OctantAlert>
        ) : null}

        {isWork && meta?.missingMedia !== undefined ? (
          <OctantAlert
            action={
              <OctantButton
                disabled={shares?.busy === true}
                onClick={() => setConfirmPartialCopy(true)}
                size="sm"
                type="button"
                variant="secondary"
              >
                Keep a copy without missing media…
              </OctantButton>
            }
            tone="warning"
          >
            This computer has your edits, but {connectSharedMissingMediaWords(meta.missingMedia)}{" "}
            {meta.missingMedia.total === 1 ? "is missing" : "are missing"}. You can keep a copy with
            placeholders for those files.
            {meta.keptUntil === undefined
              ? ""
              : ` Your saved work stays here until ${connectDay(meta.keptUntil, now)}.`}
          </OctantAlert>
        ) : null}

        {!isWork && meta?.uncachedMedia !== undefined ? (
          <OctantAlert
            action={
              <OctantButton
                disabled={shares?.busy === true}
                onClick={() => void cacheMediaForOffline()}
                size="sm"
                type="button"
                variant="secondary"
              >
                Download media for offline use ({connectLibrarySizeWords(meta.uncachedMedia.bytes)})
              </OctantButton>
            }
            tone="neutral"
          >
            {meta.uncachedMedia.count === 1
              ? "1 picture, video or font in this artifact is not saved on this computer yet."
              : `${String(meta.uncachedMedia.count)} pictures, videos or fonts in this artifact are not saved on this computer yet.`}
          </OctantAlert>
        ) : null}

        {!isCurrentVersion ? (
          <OctantAlert
            action={
              <div className="connect-shared__actions">
                <OctantButton
                  onClick={() => setSelectedVersionId(undefined)}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  Back to current
                </OctantButton>
                {effectiveMay === "edit" && selectedVersionId !== undefined ? (
                  <OctantButton
                    disabled={
                      !isActiveTargetLoaded ||
                      versionId !== selectedVersionId ||
                      loading ||
                      loadError !== undefined ||
                      shares?.busy === true
                    }
                    onClick={() => void restoreVersion(selectedVersionId, { requireLoaded: true })}
                    size="sm"
                    type="button"
                    variant="default"
                  >
                    Restore this version
                  </OctantButton>
                ) : null}
              </div>
            }
            tone="neutral"
          >
            Viewing an earlier version
            {isActiveTargetLoaded && meta?.versionAuthor?.name !== undefined
              ? ` by ${meta.versionAuthor.name}`
              : ""}
            .
          </OctantAlert>
        ) : null}

        {!isWork && standing !== undefined && standing.detail !== undefined ? (
          <OctantAlert tone={standing.tone === "held" ? "warning" : "neutral"}>
            <strong>{standing.state}.</strong> {standing.detail}
          </OctantAlert>
        ) : null}

        {meta?.sendingProblem === undefined ||
        (effectiveStanding?.kind === "refused" &&
          effectiveStanding.why === meta.sendingProblem) ? null : (
          <OctantAlert tone="warning">{connectSharedRefusalWords(meta.sendingProblem)}</OctantAlert>
        )}

        {meta?.isNearlyFull === true ? (
          <OctantAlert tone="warning">
            This share is nearly full. The owner can begin it anew to make room for more changes.
          </OctantAlert>
        ) : null}

        {meta?.both === undefined ? null : (
          <OctantAlert
            action={
              <OctantButton
                onClick={() => void dismissBoth()}
                size="sm"
                type="button"
                variant="ghost"
              >
                Dismiss
              </OctantButton>
            }
            tone="neutral"
          >
            {connectSharedBothWords(meta.both)}
          </OctantAlert>
        )}

        {meta !== undefined && meta.passedOver.length > 0 ? (
          <OctantAlert tone="warning">
            {meta.passedOver.length === 1
              ? `1 unusable version by ${meta.passedOver[0]?.name ?? "someone"} was passed over.`
              : `${String(meta.passedOver.length)} unusable versions were passed over.`}
          </OctantAlert>
        ) : null}

        {actionMessage === undefined ? null : (
          <OctantAlert tone="success">{actionMessage}</OctantAlert>
        )}
        {actionError === undefined ? null : <OctantAlert tone="danger">{actionError}</OctantAlert>}
      </div>

      <div className="shared-artifact-page__workspace">
        <main className="shared-artifact-page__content">
          {loading && displayedDefinition === undefined ? (
            <OctantEmpty state="loading" title="Loading shared artifact" />
          ) : displayedDefinition === undefined ? (
            <OctantEmpty
              detail={loadError ?? "This shared artifact could not be opened right now."}
              layout="line"
              title="Cannot open shared artifact"
            />
          ) : (
            <CanvasView
              choiceRuntime={SHARED_READONLY_CHOICE}
              {...(designAssetRuntime === undefined ? {} : { designAssetRuntime })}
              {...(designRunRuntime === undefined ? {} : { designRunRuntime })}
              {...(documentEditRuntime === undefined ? {} : { documentEditRuntime })}
              input={displayedDefinition}
              {...(layoutRuntime === undefined ? {} : { layoutRuntime })}
              {...(planRuntime === undefined ? {} : { planRuntime })}
              {...(videoRuntime === undefined ? {} : { videoRuntime })}
            />
          )}
        </main>

        {historyOpen && !isWork ? (
          <aside aria-label="Shared version history" className="shared-artifact-page__history">
            <h2 className="connect-shared__section-title">Version history</h2>
            {historyCapped ? (
              <p className="connect-shared__detail">
                Only the newest 50 versions are kept in a share. Older versions stay with the owner.
              </p>
            ) : null}
            {historyPassedOver.length > 0 ? (
              <p className="connect-shared__detail">
                {String(historyPassedOver.length)} unusable{" "}
                {historyPassedOver.length === 1 ? "version was" : "versions were"} passed over.
              </p>
            ) : null}
            <ol className="shared-artifact-page__history-list">
              {historyEntries.map((entry, idx) => {
                const isLatest = idx === 0;
                const isSelected =
                  (isLatest && selectedVersionId === undefined) ||
                  selectedVersionId === entry.versionId;
                const author = historyAuthors[String(entry.versionId)];
                return (
                  <li
                    className="shared-artifact-page__history-item"
                    data-selected={isSelected ? "true" : undefined}
                    key={String(entry.versionId)}
                  >
                    <OctantButton
                      className="connect-shared__open"
                      onClick={() => void selectVersion(isLatest ? undefined : entry.versionId)}
                      type="button"
                      variant="bare"
                    >
                      v{String(entry.sequence)} · {entry.title}
                    </OctantButton>
                    <span className="connect-shared__meta">
                      <span>
                        {author?.isOwn === true
                          ? `${author.name ?? "You"} (you)`
                          : (author?.name ?? "Someone")}
                      </span>
                      {isLatest ? <span className="connect-shared__badge">Current</span> : null}
                      {author?.isUnusable === true ? (
                        <span className="connect-shared__badge connect-shared__badge--held">
                          Passed over
                        </span>
                      ) : null}
                      {author?.isLater === true ? (
                        <span className="connect-shared__badge connect-shared__badge--held">
                          Newer Octant
                        </span>
                      ) : null}
                      <span>{connectUsedAgo(String(entry.createdAt), now)}</span>
                    </span>
                    {!isLatest && effectiveMay === "edit" && author?.isUnusable !== true ? (
                      <div>
                        <OctantButton
                          onClick={() => void restoreVersion(entry.versionId)}
                          size="sm"
                          type="button"
                          variant="ghost"
                        >
                          Restore
                        </OctantButton>
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ol>
          </aside>
        ) : null}
      </div>

      <OctantDialogPresence>
        {!peopleOpen || shares === undefined || shareId === undefined ? null : (
          <SharedPeopleDialog
            onClose={() => setPeopleOpen(false)}
            share={shareId}
            shares={shares}
          />
        )}
      </OctantDialogPresence>

      <OctantDialogPresence>
        {!reportOpen || shareId === undefined ? null : (
          <SharedReportDialog
            onClose={() => setReportOpen(false)}
            reportTo={meta?.reportTo ?? shares?.status?.reportTo}
            share={shareId}
          />
        )}
      </OctantDialogPresence>

      <OctantDialogPresence>
        {confirmLeave === undefined ? null : (
          <OctantConfirmDialog
            confirmLabel={
              confirmLeave === "all"
                ? `Leave everything from ${fromName}`
                : "Remove from Shared with me"
            }
            destructive
            onCancel={() => setConfirmLeave(undefined)}
            onConfirm={() => void confirmLeaveShare()}
            pending={shares?.busy === true}
            title={
              confirmLeave === "all"
                ? `Leave everything from ${fromName}?`
                : "Remove from Shared with me?"
            }
          >
            {confirmLeave === "all"
              ? `This removes every artifact ${fromName} shares with you from all of your computers. Sharing again will take a new invitation. Anything you wrote stays on this computer for 30 days.`
              : `This removes the artifact, its files, and its keys from all of your computers. Sharing it with you again will take a new invitation. Anything you wrote stays on this computer for 30 days.`}
          </OctantConfirmDialog>
        )}
      </OctantDialogPresence>

      <OctantDialogPresence>
        {!confirmPartialCopy || recoveryMissingMedia === undefined ? null : (
          <OctantDialog
            className="connect-shared__dialog"
            describedBy={partialDescId}
            label="Keep a copy without missing media"
            labelledBy={partialTitleId}
            onClose={() => setConfirmPartialCopy(false)}
            open
          >
            <OctantDialogHeader
              description={`This computer has your edits, but ${connectSharedMissingMediaWords(recoveryMissingMedia)} ${recoveryMissingMedia.total === 1 ? "is missing" : "are missing"}. You can keep a copy with placeholders for those files.${
                recoveryKeptUntil === undefined
                  ? ""
                  : ` Your saved work stays here until ${connectDay(recoveryKeptUntil, now)}.`
              }`}
              descriptionId={partialDescId}
              onClose={() => setConfirmPartialCopy(false)}
              title={`Keep a copy of “${title}”?`}
              titleId={partialTitleId}
            />
            <OctantDialogFooter>
              <OctantButton
                disabled={shares?.busy === true}
                onClick={() => setConfirmPartialCopy(false)}
                type="button"
                variant="secondary"
              >
                Cancel
              </OctantButton>
              {recoveryMissingMedia.canFetch ? (
                <OctantButton
                  disabled={shares?.busy === true}
                  onClick={() => {
                    setConfirmPartialCopy(false);
                    void keepCopy();
                  }}
                  type="button"
                  variant="secondary"
                >
                  Try again
                </OctantButton>
              ) : null}
              <OctantButton
                disabled={shares?.busy === true}
                onClick={() => void keepCopyWithoutMissingMedia()}
                type="button"
                variant="default"
              >
                Keep a copy without missing media
              </OctantButton>
            </OctantDialogFooter>
          </OctantDialog>
        )}
      </OctantDialogPresence>

      <OctantDialogPresence>
        {!confirmDiscard ? null : (
          <OctantConfirmDialog
            confirmLabel="Discard"
            destructive
            onCancel={() => setConfirmDiscard(false)}
            onConfirm={() => void confirmDiscardWork()}
            pending={shares?.busy === true}
            title={`Discard “${title}”?`}
          >
            This removes the kept copy from this computer. Choose Keep a copy first if you want to
            save it as your own artifact.
          </OctantConfirmDialog>
        )}
      </OctantDialogPresence>
    </div>
  );
}

function SharedPeopleDialog(props: {
  readonly shares: ConnectShares;
  readonly share: ConnectSharedId;
  readonly onClose: () => void;
}) {
  const { share, shares } = props;
  const titleId = useId();
  const descriptionId = useId();
  const [list, setList] = useState<ConnectSharedHostShare>();
  const [problem, setProblem] = useState<string>();
  const [comparing, setComparing] = useState<number>();

  useEffect(() => {
    let cancelled = false;
    void shares.run({ kind: "list", share }).then((outcome) => {
      if (cancelled) return;
      if (outcome.list !== undefined) setList(outcome.list);
      else setProblem(outcome.refused ?? "Could not load people in this share.");
    });
    return () => {
      cancelled = true;
    };
  }, [share, shares.run]);

  const myCard = shares.status?.card;

  return (
    <OctantDialog
      className="connect-shared__dialog"
      describedBy={descriptionId}
      label="People in this share"
      labelledBy={titleId}
      onClose={props.onClose}
      open
    >
      <OctantDialogHeader
        description="Everyone in this share sees these names. Compare 20-digit numbers with someone to check that nobody is in between."
        descriptionId={descriptionId}
        onClose={props.onClose}
        title="People in this share"
        titleId={titleId}
      />

      {problem !== undefined ? <OctantAlert tone="danger">{problem}</OctantAlert> : null}
      {list === undefined && problem === undefined ? (
        <p className="connect-shared__detail">Loading people…</p>
      ) : null}

      {list === undefined ? null : (
        <ul className="connect-shared__list">
          {list.people.map((person) => {
            const label = person.name ?? person.address ?? "Someone";
            const showing = comparing === person.person;
            const entries = [
              ...(myCard === undefined ? [] : [{ label: "Your computer", card: myCard }]),
              ...person.cards.map((card, idx) => ({
                label:
                  person.cards.length === 1
                    ? `${label}'s computer`
                    : `${label}'s computer ${String(idx + 1)}`,
                card,
              })),
            ];
            return (
              <li className="connect-shared__row" key={person.person}>
                <div className="connect-shared__row-main">
                  <span className="connect-shared__title">
                    {label}
                    {person.own === true ? " (you)" : ""}
                  </span>
                  <span className="connect-shared__meta">
                    <span className="connect-shared__badge">
                      {connectSharedRightLabel(person.may)}
                    </span>
                    {person.address === undefined ? null : <span>{person.address}</span>}
                    <span>
                      {person.cards.length === 1
                        ? "1 computer"
                        : `${String(person.cards.length)} computers`}
                    </span>
                  </span>
                  {showing ? <ConnectSharedNumbers entries={entries} shares={shares} /> : null}
                </div>
                {person.own === true || person.cards.length === 0 ? null : (
                  <OctantButton
                    onClick={() => setComparing(showing ? undefined : person.person)}
                    size="sm"
                    type="button"
                    variant="ghost"
                  >
                    {showing ? "Hide numbers" : "Compare numbers"}
                  </OctantButton>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <OctantDialogFooter>
        <OctantButton onClick={props.onClose} type="button" variant="default">
          Done
        </OctantButton>
      </OctantDialogFooter>
    </OctantDialog>
  );
}

function SharedReportDialog(props: {
  readonly share: ConnectSharedId;
  readonly reportTo?: string | undefined;
  readonly onClose: () => void;
}) {
  const titleId = useId();
  const descriptionId = useId();
  const [copied, setCopied] = useState(false);

  const copyId = () => {
    void navigator.clipboard
      .writeText(String(props.share))
      .then(() => setCopied(true))
      .catch(() => setCopied(false));
  };

  return (
    <OctantDialog
      className="connect-shared__dialog"
      describedBy={descriptionId}
      label="Report shared artifact"
      labelledBy={titleId}
      onClose={props.onClose}
      open
    >
      <OctantDialogHeader
        description="Whoever runs Octant Connect cannot read shared artifacts, so Octant sends nothing by itself. Write to the service operator directly with the share ID below."
        descriptionId={descriptionId}
        onClose={props.onClose}
        title="Report misuse"
        titleId={titleId}
      />

      <div className="connect-shared__numbers">
        <div className="connect-shared__number-row">
          <span className="connect-shared__number-label">Where to report</span>
          <span>
            {props.reportTo ?? "Whoever runs your Octant Connect service (no contact set)"}
          </span>
        </div>
        <div className="connect-shared__number-row">
          <span className="connect-shared__number-label">Share ID</span>
          <code className="connect-shared__digits">{String(props.share)}</code>
        </div>
      </div>

      <OctantDialogFooter>
        <OctantButton onClick={copyId} type="button" variant="secondary">
          {copied ? "Copied share ID" : "Copy share ID"}
        </OctantButton>
        <OctantButton onClick={props.onClose} type="button" variant="default">
          Close
        </OctantButton>
      </OctantDialogFooter>
    </OctantDialog>
  );
}
