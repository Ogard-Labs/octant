import "../styles/canvas-inline.css";
import type { CanvasClient } from "@octant/client-runtime/canvas-client";
import { decodeCanvasActor, decodeCanvasVersionId } from "@octant/contracts/canvas";
import type { CanvasThreadReferenceCard } from "@octant/contracts/canvas-cards";
import type { CanvasHtmlFileRequest, CanvasHtmlFileSlide } from "@octant/contracts/canvas-export";
import type { CanvasRestoreScope } from "@octant/contracts/canvas-revision";
import { decodeUtcTimestamp } from "@octant/contracts/events";
import {
  ChevronsDownUp,
  ChevronsUpDown,
  Ellipsis,
  PanelsTopLeft,
  Maximize2,
  Minimize2,
  PanelRight,
  RotateCcw,
} from "../ui/icons";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantMenu, type OctantMenuAction } from "../ui/base/OctantMenu";
import { OctantTooltip } from "../ui/base/OctantTooltip";
import { CanvasThreadReferenceCard as CanvasReferenceRow } from "./CanvasThreadReferenceCard";
import { CanvasView } from "./CanvasView";
import { canvasDigest } from "./canvasDigest";
import { useCanvasDefinition } from "./useCanvasDefinition";
import { readWorkspaceFrameTheme, type DesignAssetRuntime } from "./blocks/designDocument";
import { designRunRuntimeFor } from "./blocks/designRunningFrame";
import { deckSlidePictures, deckSlideStills } from "./canvasHtmlFile";
import type { CanvasChoiceRuntime } from "./blocks/ChoiceBlock";
import type { CanvasMapTileRuntime } from "./blocks/MapBlock";
import type { ThreadMessageQueueClient } from "../messageQueue/threadMessageQueueClient";
import { useCanvasNetworkAccess } from "./useCanvasNetworkAccess";
import { OctantSpinner } from "../ui/base/OctantSpinner";
import { useCanvasLookFaces } from "./useCanvasLookFaces";

const SHOWN_AS_CARD_KEY = "octant.canvas.shown-as-card.v1";
const EXPANDED_KEY = "octant.canvas.expanded.v1";
/** Oldest entries fall off first; a list never grows without bound. */
const MAX_REMEMBERED = 500;

/**
 * Which Canvases the person folded to a card or expanded, each kept as a list
 * in this window's local storage. A view preference, not part of the Canvas:
 * losing it only returns a Canvas to how the thread first showed it, so no
 * failure here may block the transcript.
 */
function readRememberedCanvases(
  key: string,
  storage: Pick<Storage, "getItem"> | undefined,
): ReadonlySet<string> {
  if (storage === undefined) return new Set();
  try {
    const raw = storage.getItem(key);
    if (raw === null) return new Set();
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((entry): entry is string => typeof entry === "string"));
  } catch {
    return new Set();
  }
}

function rememberCanvas(
  key: string,
  canvasId: string,
  remembered: boolean,
  storage: Storage | undefined,
): void {
  if (storage === undefined) return;
  try {
    const others = [...readRememberedCanvases(key, storage)].filter((entry) => entry !== canvasId);
    const next = remembered ? [...others, canvasId].slice(-MAX_REMEMBERED) : others;
    storage.setItem(key, JSON.stringify(next));
  } catch {
    // The change already happened on screen; remembering it is a convenience.
  }
}

export function readCanvasesShownAsCard(
  storage: Pick<Storage, "getItem"> | undefined = globalThis.localStorage,
): ReadonlySet<string> {
  return readRememberedCanvases(SHOWN_AS_CARD_KEY, storage);
}

export function rememberCanvasShownAsCard(
  canvasId: string,
  shownAsCard: boolean,
  storage: Storage | undefined = globalThis.localStorage,
): void {
  rememberCanvas(SHOWN_AS_CARD_KEY, canvasId, shownAsCard, storage);
}

export function readCanvasesExpanded(
  storage: Pick<Storage, "getItem"> | undefined = globalThis.localStorage,
): ReadonlySet<string> {
  return readRememberedCanvases(EXPANDED_KEY, storage);
}

export function rememberCanvasExpanded(
  canvasId: string,
  expanded: boolean,
  storage: Storage | undefined = globalThis.localStorage,
): void {
  rememberCanvas(EXPANDED_KEY, canvasId, expanded, storage);
}

/**
 * How the thread shows one Canvas. `rest` is how the thread first shows it:
 * a capped, faded teaser when the agent asked for inline, a preview card when
 * it asked for inline but the Canvas holds a block worked on in the sidebar,
 * otherwise a row.
 * `card` folds an inline Canvas to its header. `expanded` draws the whole
 * Canvas in place, for any Canvas, at the person's request.
 */
type ThreadCanvasView = "rest" | "card" | "expanded";

function initialView(canvasId: string, inline: boolean): ThreadCanvasView {
  if (readCanvasesExpanded().has(canvasId)) return "expanded";
  return inline && readCanvasesShownAsCard().has(canvasId) ? "card" : "rest";
}

export interface InlineCanvasThreadContext {
  readonly mode: "chat" | "work" | "code";
  readonly threadId: string;
  readonly queueClient: ThreadMessageQueueClient;
}

const INLINE_CHOICE_MODE_NAMES: Record<InlineCanvasThreadContext["mode"], string> = {
  chat: "Chat",
  work: "Work",
  code: "Code",
};

export interface InlineThreadCanvasProps {
  readonly client: CanvasClient;
  readonly card: CanvasThreadReferenceCard;
  readonly onOpen?: (card: CanvasThreadReferenceCard) => void;
  /**
   * What opening does, in the person's words. Work and Code open the dock's
   * Canvas tool beside the thread; Chat has no Canvas dock tool and opens a tab.
   */
  readonly openLabel?: string;
  /**
   * Owning thread context for interactive compact choice blocks inline. Absent,
   * choices render read-only. Provenance is still verified against the Canvas's
   * own mode and threadId before enabling Send.
   */
  readonly thread?: InlineCanvasThreadContext;
}

/**
 * A Canvas drawn in the conversation that wrote it. It is a view of the
 * thread's Canvas, never a copy: it reads the current version from the host,
 * opens the same document in the sidebar, and leaves editing, comments and
 * sharing there. No layout, plan, comment, or action runtime reaches it, so
 * nothing drawn here can journal a version.
 *
 * Any Canvas can be expanded in place, including one the thread shows as a
 * row; the agent's choice of presentation only decides how it first appears.
 */
const LOCAL_RESTORE_ACTOR = decodeCanvasActor({
  kind: "local-user",
  actorId: "00000000-0000-4000-8000-000000000002",
});

function useRestoreBeforeTurn(client: CanvasClient, card: CanvasThreadReferenceCard) {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | undefined>(undefined);
  const [conflict, setConflict] = useState<
    | {
        readonly targetVersionId: string;
        readonly expectedSequence: number;
        readonly targetSequence: number;
        readonly scope: CanvasRestoreScope;
        readonly message: string;
      }
    | undefined
  >(undefined);

  const runRestore = useCallback(
    async (override?: {
      readonly targetVersionId: string;
      readonly expectedSequence: number;
      readonly targetSequence: number;
      readonly scope: CanvasRestoreScope;
      readonly acknowledgeConflicts: boolean;
    }) => {
      const restore = client.restoreVersion;
      if (restore === undefined) return;
      setBusy(true);
      setNotice(undefined);
      try {
        let targetVersionId = override?.targetVersionId;
        let expectedSequence = override?.expectedSequence;
        let targetSequence = override?.targetSequence;
        let scope: CanvasRestoreScope | undefined = override?.scope;
        if (
          targetVersionId === undefined ||
          expectedSequence === undefined ||
          targetSequence === undefined ||
          scope === undefined
        ) {
          const historyOutcome = await client.history(card.canvasId);
          if (historyOutcome.kind !== "ready") {
            setNotice("Version history is unavailable.");
            return;
          }
          const sorted = [...historyOutcome.history.entries].sort(
            (left, right) => left.sequence - right.sequence,
          );
          const headSequence = sorted.at(-1)?.sequence ?? 1;
          const current =
            sorted.find((entry) => String(entry.versionId) === String(card.versionId)) ??
            sorted.find(
              (entry) =>
                String(entry.versionId) === String(historyOutcome.history.currentVersionId),
            );
          if (current === undefined) {
            setNotice("This version is no longer in history.");
            return;
          }
          const currentIdx = sorted.findIndex((entry) => entry.sequence === current.sequence);
          const upToCurrent = sorted.slice(0, currentIdx + 1);
          const turnEntry =
            current.checkpoint?.kind === "agent-turn" && current.checkpoint.turnId !== undefined
              ? current
              : [...upToCurrent]
                  .reverse()
                  .find(
                    (entry) =>
                      entry.checkpoint?.kind === "agent-turn" &&
                      entry.checkpoint.turnId !== undefined,
                  );
          if (
            turnEntry?.checkpoint?.kind === "agent-turn" &&
            turnEntry.checkpoint.turnId !== undefined
          ) {
            const turnId = turnEntry.checkpoint.turnId;
            const earliestIdx = sorted.findIndex(
              (entry) =>
                entry.checkpoint?.kind === "agent-turn" && entry.checkpoint.turnId === turnId,
            );
            const baseline = earliestIdx > 0 ? sorted[earliestIdx - 1] : undefined;
            if (baseline === undefined) {
              setNotice("This is the first version. There is nothing earlier to restore.");
              return;
            }
            targetVersionId = String(baseline.versionId);
            targetSequence = baseline.sequence;
            expectedSequence = headSequence;
            scope = { kind: "agent-turn", turnId };
          } else if (upToCurrent.some((entry) => entry.checkpoint !== undefined)) {
            setNotice("No agent turn to restore on this artifact.");
            return;
          } else {
            let targetIdx = currentIdx;
            while (targetIdx >= 0 && sorted[targetIdx]?.createdBy?.kind === "local-user") {
              targetIdx -= 1;
            }
            if (targetIdx < 0) {
              setNotice("No agent turn to restore on this artifact.");
              return;
            }
            const baseline = targetIdx > 0 ? sorted[targetIdx - 1] : undefined;
            if (baseline === undefined) {
              setNotice("This is the first version. There is nothing earlier to restore.");
              return;
            }
            targetVersionId = String(baseline.versionId);
            targetSequence = baseline.sequence;
            expectedSequence = headSequence;
            scope = { kind: "whole-version" };
          }
        }
        const result = await restore({
          kind: "canvas-version-restore",
          canvasId: card.canvasId,
          versionId: decodeCanvasVersionId(globalThis.crypto.randomUUID()),
          targetVersionId: decodeCanvasVersionId(targetVersionId),
          scope,
          expectedSequence,
          acknowledgeConflicts: override?.acknowledgeConflicts === true,
          actor: LOCAL_RESTORE_ACTOR,
          issuedAt: decodeUtcTimestamp(new Date().toISOString()),
        });
        if (result.kind === "accepted") {
          setConflict(undefined);
          setNotice(`Restored v${String(targetSequence)}.`);
          return;
        }
        if (result.denialCode === "restore-conflicts") {
          setConflict({
            targetVersionId,
            expectedSequence,
            targetSequence,
            scope,
            message: result.message,
          });
          return;
        }
        setConflict(undefined);
        setNotice(result.message);
      } catch {
        setNotice("Could not restore the previous version.");
      } finally {
        setBusy(false);
      }
    },
    [card.canvasId, card.versionId, client],
  );

  const offered = client.restoreVersion !== undefined && card.status === "ready";
  return {
    offered,
    busy,
    notice,
    onRestore: offered ? () => void runRestore() : undefined,
    conflict:
      conflict === undefined
        ? undefined
        : {
            message: conflict.message,
            onConfirm: () =>
              void runRestore({
                targetVersionId: conflict.targetVersionId,
                expectedSequence: conflict.expectedSequence,
                targetSequence: conflict.targetSequence,
                scope: conflict.scope,
                acknowledgeConflicts: true,
              }),
            onCancel: () => setConflict(undefined),
          },
  };
}

export function InlineThreadCanvas(props: InlineThreadCanvasProps) {
  const { card, client } = props;
  const restore = useRestoreBeforeTurn(client, card);
  const canvasId = String(card.canvasId);
  const inline = card.presentation === "inline";
  const [view, setView] = useState<ThreadCanvasView>(() => initialView(canvasId, inline));
  const loaded = useCanvasDefinition(
    client,
    card,
    view !== "card" && (inline || view === "expanded"),
  );
  const digest = loaded.kind === "ready" ? canvasDigest(loaded.definition) : undefined;
  const loadedVersionId = loaded.kind === "ready" ? String(loaded.versionId) : undefined;
  // An inline HTML visual produced by `octant_html` is a single `inline-visual`
  // document block: it runs immediately in place without a manual Run click and
  // renders chromeless on the conversation surface. Regular prototypes and
  // third-party HTML imports keep the manual Run gate and card chrome.
  const isInlineVisual =
    inline &&
    loaded.kind === "ready" &&
    loaded.definition.blocks.length === 1 &&
    loaded.definition.blocks[0]?.kind === "design" &&
    loaded.definition.blocks[0].size === "document" &&
    String(loaded.definition.blocks[0].blockId) === "inline-visual";
  // The switch is set in the sidebar; a prototype here still says when its
  // Canvas's network is on, because the host serves this page the same way.
  const network = useCanvasNetworkAccess({
    client,
    canvasId: card.canvasId,
    offered:
      loaded.kind === "ready" &&
      loaded.definition.blocks.some(
        (block) => block.kind === "design" && block.runsScript === true,
      ),
  });
  useCanvasLookFaces(
    client,
    card.canvasId,
    loadedVersionId,
    loaded.kind === "ready" ? loaded.definition.designSystem : undefined,
  );
  const designAssetRuntime = useMemo<DesignAssetRuntime | undefined>(() => {
    const designAssets = client.designAssets;
    if (designAssets === undefined || loadedVersionId === undefined) return undefined;
    const htmlFile = client.htmlFile;
    const versionId = decodeCanvasVersionId(loadedVersionId);
    const slideRequest = (slide: CanvasHtmlFileSlide): CanvasHtmlFileRequest => ({
      schemaVersion: 1,
      kind: "canvas-html-file",
      canvasId: card.canvasId,
      versionId,
      form: "slide-png",
      slide,
      frameTheme: readWorkspaceFrameTheme(document.documentElement),
    });
    return {
      resolve: async (blockId) => {
        const outcome = await designAssets({
          canvasId: card.canvasId,
          versionId: loadedVersionId,
          blockId,
          marks: "recorded",
        });
        return outcome.kind === "ready" ? outcome.assets : undefined;
      },
      // A slide that runs script is its still, the picture the host takes of
      // its running page.
      ...(htmlFile === undefined
        ? {}
        : {
            slideStill: deckSlideStills(htmlFile, slideRequest),
            // The deck's list copies any slide as the same picture.
            slidePicture: deckSlidePictures(htmlFile, slideRequest),
          }),
    };
  }, [card.canvasId, client.designAssets, client.htmlFile, loadedVersionId]);
  const designRunRuntime = useMemo(
    () =>
      loadedVersionId === undefined
        ? undefined
        : designRunRuntimeFor(client, {
            canvasId: card.canvasId,
            versionId: loadedVersionId,
            runsOnOpen: isInlineVisual,
            networkOn: network.allowed === true,
          }),
    [card.canvasId, client, isInlineVisual, loadedVersionId, network.allowed],
  );
  const mapTileRuntime = useMemo<CanvasMapTileRuntime | undefined>(() => {
    const fetchTile = client.mapTile;
    if (fetchTile === undefined) return undefined;
    return {
      loadTile: ({ z, x, y, signal }) =>
        fetchTile({
          canvasId: card.canvasId,
          z,
          x,
          y,
          ...(signal === undefined ? {} : { signal }),
        }),
    };
  }, [card.canvasId, client.mapTile]);
  const unconfirmedChoiceSends = useRef<Map<string, string>>(new Map());
  const changeLibrary = client.changeLibrary;
  const choiceRuntime = useMemo<CanvasChoiceRuntime | undefined>(() => {
    const thread = props.thread;
    if (loaded.kind !== "ready" || thread === undefined) return undefined;
    const change = changeLibrary;
    const choiceKeeper =
      change === undefined
        ? undefined
        : async () =>
            (await import("./blocks/choiceKeeper")).canvasChoiceKeeper({
              canvasId: card.canvasId,
              change,
              load: client.choiceAnswers,
              revise: client.reviseChoiceAnswers,
            });
    const { provenance } = loaded.definition;
    if (
      provenance.mode !== thread.mode ||
      String(provenance.threadId) !== String(thread.threadId)
    ) {
      return undefined;
    }
    return {
      kind: "can-send",
      threadLabel: `the ${INLINE_CHOICE_MODE_NAMES[thread.mode]} thread`,
      // A chosen look or template is kept through the person's own library;
      // the code that keeps it loads only when the person sends or keeps.
      ...(choiceKeeper === undefined
        ? {}
        : {
            keep: {
              keep: async (offer) => (await choiceKeeper()).keep(offer),
              record: async (block, response) => (await choiceKeeper()).record?.(block, response),
            },
          }),
      onSend: async (block, response) => {
        const key = [String(card.canvasId), String(block.blockId), JSON.stringify(response)].join(
          ":",
        );
        const id = unconfirmedChoiceSends.current.get(key) ?? crypto.randomUUID();
        unconfirmedChoiceSends.current.set(key, id);
        // Load message-formatting and turn-enqueue helpers only when a person
        // sends an inline choice, keeping them out of the initial renderer chunk.
        const [{ canvasChoiceMessage }, { enqueueCanvasCommentTurn }] = await Promise.all([
          import("./canvasChoiceMessage"),
          import("./canvasCommentAgentTurn"),
        ]);
        const sent = await enqueueCanvasCommentTurn(thread.queueClient, {
          mode: thread.mode,
          threadId: thread.threadId,
          prompt: canvasChoiceMessage({
            canvasTitle: loaded.definition.title,
            canvasId: String(card.canvasId),
            block,
            response,
          }),
          attemptKey: `${key}:${id}`,
          canvasSelection: {
            canvasId: card.canvasId,
            versionId: loaded.versionId,
            sequence: loaded.sequence,
            displayName: loaded.definition.title,
            scope: "whole-canvas",
          },
        });
        if (sent.status === "sent") unconfirmedChoiceSends.current.delete(key);
        return sent;
      },
    };
  }, [
    card.canvasId,
    changeLibrary,
    client.choiceAnswers,
    client.reviseChoiceAnswers,
    loaded,
    props.thread,
  ]);
  const [clipped, setClipped] = useState(false);
  const [wheelInCanvas, setWheelInCanvas] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const expanded = view === "expanded";
  // Expanding a row replaces the row, and the button that had focus with it;
  // without this the browser drops focus to the page and a keyboard user starts
  // over at the top of the transcript.
  const focusToggleOnShow = useRef(false);
  useEffect(() => {
    if (!focusToggleOnShow.current) return;
    focusToggleOnShow.current = false;
    toggleRef.current?.focus();
  }, [view]);

  // The body is capped rather than free to scroll: a nested scroller would
  // take the wheel from the thread. Content past the cap fades; expanded, it
  // scrolls only once the person focuses the region.
  useEffect(() => {
    if (isInlineVisual) {
      setClipped(false);
      return;
    }
    const body = bodyRef.current;
    if (body === null || loaded.kind !== "ready") return;
    const measure = () => setClipped(body.scrollHeight > body.clientHeight + 1);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(body);
    for (const child of body.children) observer.observe(child);
    return () => observer.disconnect();
  }, [isInlineVisual, loaded, view]);

  const show = (next: ThreadCanvasView) => {
    rememberCanvasExpanded(canvasId, next === "expanded");
    if (inline) rememberCanvasShownAsCard(canvasId, next === "card");
    setWheelInCanvas(false);
    setView(next);
  };

  if (!inline && !expanded) {
    return (
      <CanvasReferenceRow
        card={card}
        client={client}
        onExpand={() => {
          focusToggleOnShow.current = true;
          show("expanded");
        }}
        previewWhenAskedInline
        restoreBusy={restore.busy}
        {...(restore.onRestore === undefined ? {} : { onRestoreBeforeTurn: restore.onRestore })}
        {...(restore.notice === undefined ? {} : { restoreNotice: restore.notice })}
        {...(restore.conflict === undefined ? {} : { restoreConflict: restore.conflict })}
        {...(props.onOpen === undefined ? {} : { onOpen: props.onOpen })}
      />
    );
  }

  const openLabel = props.openLabel ?? "Open in sidebar";
  if (isInlineVisual && view !== "card") {
    return (
      <section
        aria-label={`Artifact: ${card.title}`}
        className="thread-canvas thread-canvas--visual"
        data-transcript-canvas={canvasId}
        data-kind={digest?.kind}
        data-shown-as="inline"
        data-testid="thread-canvas"
        data-visual="true"
      >
        <div className="thread-canvas__viewport">
          <div className="thread-canvas__body">
            <CanvasView
              input={loaded.definition}
              placement="thread"
              {...(choiceRuntime === undefined ? {} : { choiceRuntime })}
              {...(designAssetRuntime === undefined ? {} : { designAssetRuntime })}
              {...(designRunRuntime === undefined ? {} : { designRunRuntime })}
              {...(mapTileRuntime === undefined ? {} : { mapTileRuntime })}
            />
          </div>
        </div>
        {restore.conflict !== undefined ? (
          <div
            className="canvas-ref__restore-bar"
            data-testid="canvas-card-restore-conflict"
            role="status"
          >
            <span>{restore.conflict.message}</span>
            <span className="canvas-ref__restore-actions">
              <OctantButton
                disabled={restore.busy}
                onClick={restore.conflict.onConfirm}
                size="sm"
                type="button"
                variant="secondary"
              >
                Restore anyway
              </OctantButton>
              <OctantButton
                disabled={restore.busy}
                onClick={restore.conflict.onCancel}
                size="sm"
                type="button"
                variant="ghost"
              >
                Cancel
              </OctantButton>
            </span>
          </div>
        ) : restore.notice !== undefined ? (
          <p
            className="canvas-ref__restore-note"
            data-testid="canvas-card-restore-status"
            role="status"
          >
            {restore.notice}
          </p>
        ) : null}
        <footer className="thread-canvas__visual-footer">
          <span className="thread-canvas__visual-title">{card.title}</span>
          <div className="thread-canvas__actions">
            <OctantTooltip label="Show as card" side="top">
              <OctantButton
                aria-expanded
                aria-label="Show as card"
                className="thread-canvas__action"
                onClick={() => show("card")}
                size="icon"
                type="button"
                variant="ghost"
              >
                <ChevronsDownUp aria-hidden="true" size={16} />
              </OctantButton>
            </OctantTooltip>
            {restore.onRestore === undefined ? null : (
              <OctantTooltip label="Restore before this turn" side="top">
                <OctantButton
                  aria-label="Restore before this turn"
                  className="thread-canvas__action"
                  data-testid="canvas-card-restore"
                  disabled={restore.busy}
                  onClick={restore.onRestore}
                  size="icon"
                  type="button"
                  variant="ghost"
                >
                  <RotateCcw aria-hidden="true" size={16} />
                </OctantButton>
              </OctantTooltip>
            )}
            {props.onOpen === undefined ? null : (
              <OctantTooltip label={openLabel} side="top">
                <OctantButton
                  aria-label={openLabel}
                  className="thread-canvas__action"
                  onClick={() => props.onOpen?.(card)}
                  size="icon"
                  type="button"
                  variant="ghost"
                >
                  <PanelRight aria-hidden="true" size={16} />
                </OctantButton>
              </OctantTooltip>
            )}
          </div>
        </footer>
      </section>
    );
  }
  // A row expanded in place folds straight back to its row, which is its card.
  // Folded to a card, the one size action is to show it in the thread again.
  const toggle = !inline
    ? { label: "Show as card", next: "rest" as const, icon: ChevronsDownUp }
    : view === "card"
      ? { label: "Show in thread", next: "rest" as const, icon: ChevronsUpDown }
      : expanded
        ? { label: "Collapse", next: "rest" as const, icon: Minimize2 }
        : { label: "Expand in thread", next: "expanded" as const, icon: Maximize2 };
  const ToggleIcon = toggle.icon;
  // The header keeps two icons, the size action and Open; the rarer actions
  // wait in its "…" menu. Four icons in a row read as unlabelled clutter.
  const moreActions: ReadonlyArray<OctantMenuAction> = [
    ...(!inline
      ? []
      : view === "card"
        ? [{ label: "Expand in thread", onSelect: () => show("expanded") }]
        : [{ label: "Show as card", onSelect: () => show("card") }]),
    ...(restore.onRestore === undefined
      ? []
      : [
          {
            label: "Restore before this turn",
            disabled: restore.busy,
            onSelect: restore.onRestore,
          },
        ]),
  ];

  return (
    <section
      aria-label={`Artifact: ${card.title}`}
      className="thread-canvas"
      data-transcript-canvas={inline ? canvasId : undefined}
      data-kind={digest?.kind}
      data-shown-as={view === "card" ? "card" : expanded ? "expanded" : "inline"}
      data-testid="thread-canvas"
    >
      <header className="thread-canvas__header">
        <PanelsTopLeft aria-hidden="true" className="thread-canvas__icon" size={16} />
        <h3 className="thread-canvas__title">{card.title}</h3>
        <div className="thread-canvas__actions">
          <OctantTooltip label={toggle.label} side="top">
            <OctantButton
              aria-label={toggle.label}
              className="thread-canvas__action"
              onClick={() => show(toggle.next)}
              ref={toggleRef}
              size="icon"
              type="button"
              variant="ghost"
            >
              <ToggleIcon aria-hidden="true" size={16} />
            </OctantButton>
          </OctantTooltip>
          {props.onOpen === undefined ? null : (
            <OctantTooltip label={openLabel} side="top">
              <OctantButton
                aria-label={openLabel}
                className="thread-canvas__action"
                onClick={() => props.onOpen?.(card)}
                size="icon"
                type="button"
                variant="ghost"
              >
                <PanelRight aria-hidden="true" size={16} />
              </OctantButton>
            </OctantTooltip>
          )}
          {moreActions.length === 0 ? null : (
            <OctantMenu
              actions={moreActions}
              align="end"
              items={[]}
              onValueChange={() => undefined}
              selectionMode="action"
              trigger={<Ellipsis aria-hidden="true" size={16} />}
              triggerClassName="thread-canvas__overflow"
              triggerLabel="More artifact actions"
              triggerTooltip="More"
              value=""
            />
          )}
        </div>
      </header>
      {restore.conflict !== undefined ? (
        <div
          className="canvas-ref__restore-bar"
          data-testid="canvas-card-restore-conflict"
          role="status"
        >
          <span>{restore.conflict.message}</span>
          <span className="canvas-ref__restore-actions">
            <OctantButton
              disabled={restore.busy}
              onClick={restore.conflict.onConfirm}
              size="sm"
              type="button"
              variant="secondary"
            >
              Restore anyway
            </OctantButton>
            <OctantButton
              disabled={restore.busy}
              onClick={restore.conflict.onCancel}
              size="sm"
              type="button"
              variant="ghost"
            >
              Cancel
            </OctantButton>
          </span>
        </div>
      ) : restore.notice !== undefined ? (
        <p
          className="canvas-ref__restore-note"
          data-testid="canvas-card-restore-status"
          role="status"
        >
          {restore.notice}
        </p>
      ) : null}
      {view === "card" ? null : loaded.kind === "loading" ? (
        <p className="thread-canvas__status" role="status">
          <OctantSpinner size={16} />
          Loading artifact
        </p>
      ) : loaded.kind === "unavailable" ? (
        <p className="thread-canvas__status" role="status">
          This artifact can't be shown here. Open it to see why.
        </p>
      ) : expanded ? (
        <div className="thread-canvas__viewport">
          {/* The thread keeps the wheel until the person focuses this region
              (a click or Tab); then it scrolls only the Canvas, and Escape
              hands the wheel back. */}
          <div
            aria-label={`${card.title} content`}
            className="thread-canvas__body"
            data-clipped={clipped ? "true" : "false"}
            data-wheel={wheelInCanvas ? "canvas" : "thread"}
            onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget)) setWheelInCanvas(false);
            }}
            onFocus={() => setWheelInCanvas(true)}
            onKeyDown={(event) => {
              if (event.key !== "Escape") return;
              event.preventDefault();
              toggleRef.current?.focus({ preventScroll: true });
            }}
            ref={bodyRef}
            role="region"
            tabIndex={0}
          >
            <CanvasView
              input={loaded.definition}
              placement="thread"
              {...(choiceRuntime === undefined ? {} : { choiceRuntime })}
              {...(designAssetRuntime === undefined ? {} : { designAssetRuntime })}
              {...(designRunRuntime === undefined ? {} : { designRunRuntime })}
              {...(mapTileRuntime === undefined ? {} : { mapTileRuntime })}
            />
          </div>
        </div>
      ) : (
        <div className="thread-canvas__viewport">
          <div
            className="thread-canvas__body"
            data-clipped={clipped ? "true" : "false"}
            ref={bodyRef}
          >
            <CanvasView
              input={loaded.definition}
              placement="thread"
              {...(choiceRuntime === undefined ? {} : { choiceRuntime })}
              {...(designAssetRuntime === undefined ? {} : { designAssetRuntime })}
              {...(designRunRuntime === undefined ? {} : { designRunRuntime })}
              {...(mapTileRuntime === undefined ? {} : { mapTileRuntime })}
            />
          </div>
          {/* Outside the faded body, so the offer itself is never faded. A
              visualization taller than the cap may read better at the
              sidebar's size, so opening it is offered beside expanding it. */}
          {clipped ? (
            <div className="thread-canvas__more">
              <OctantButton
                onClick={() => show("expanded")}
                size="sm"
                type="button"
                variant="secondary"
              >
                Show the whole artifact
              </OctantButton>
              {props.onOpen === undefined ? null : (
                // Named apart from the header's open control, which does the
                // same thing: two buttons with one name in a region read to a
                // screen reader as a duplicate. The visible words lead the name.
                <OctantButton
                  aria-label={`${openLabel}: ${card.title}`}
                  onClick={() => props.onOpen?.(card)}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  {openLabel}
                </OctantButton>
              )}
            </div>
          ) : null}
        </div>
      )}
    </section>
  );
}

/**
 * The Canvases a turn wrote, after the row that turn ends on: one the agent
 * asked to show inline drawn in place (or, when it holds a plan, a mockup, or
 * a device-size design, a preview card that opens it), any other as the row
 * that opens it. Each can be expanded in the thread.
 */
export function ThreadCanvases(props: {
  readonly cards: ReadonlyArray<CanvasThreadReferenceCard> | undefined;
  readonly client: CanvasClient;
  readonly onOpen?: (card: CanvasThreadReferenceCard) => void;
  readonly openLabel?: string;
  readonly thread?: InlineCanvasThreadContext;
}) {
  if (props.cards === undefined || props.cards.length === 0) return null;
  return (
    <div className="thread-canvas-list">
      {props.cards.map((card) => (
        <InlineThreadCanvas
          card={card}
          client={props.client}
          key={String(card.canvasId)}
          {...(props.onOpen === undefined ? {} : { onOpen: props.onOpen })}
          {...(props.openLabel === undefined ? {} : { openLabel: props.openLabel })}
          {...(props.thread === undefined ? {} : { thread: props.thread })}
        />
      ))}
    </div>
  );
}
